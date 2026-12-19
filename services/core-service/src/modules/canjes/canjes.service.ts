import { Injectable, Logger } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource, EntityManager, LessThan } from "typeorm";
import {
  InternalHttpClient,
  esViolacionDeUnicidad,
} from "@beautyspot/nest-common";
import {
  CanjeDePuntos,
  EstadoDelCanje,
} from "../../entities/canje-de-puntos.entity";
import { ClientsService } from "../clients/clients.service";

/** Tiempo que un canje sigue reservado hasta que el barrido lo revisa. */
export const ESPERA_DE_UN_CANJE_MS = 15 * 60 * 1000;

/** Canjes que revisa cada pasada del barrido; el resto espera a la siguiente. */
const MAXIMO_POR_BARRIDO = 100;

/** Lo que identifica un canje: el negocio y el intento de cobro. */
export interface IntentoDeCanje {
  businessId: string;
  clientId: string;
  solicitudId: string;
}

/** Cómo acabó la revisión de un canje huérfano. */
export type DesenlaceDelBarrido = "confirmado" | "devuelto" | "pendiente";

/**
 * Canjes de puntos por intento de cobro: se reservan, el cobro los confirma por
 * el bus y el barrido devuelve los que se quedan sin cobro.
 */
@Injectable()
export class CanjesService {
  private readonly logger = new Logger(CanjesService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly clients: ClientsService,
    private readonly http: InternalHttpClient
  ) {}

  /**
   * Descuenta los puntos del intento una sola vez y dice si el cliente los
   * tiene. Un canje devuelto vuelve a descontarse.
   */
  async reservar(intento: IntentoDeCanje, puntos: number): Promise<boolean> {
    try {
      return await this.dataSource.transaction((manager) =>
        this.reservarEn(manager, intento, puntos)
      );
    } catch (error) {
      // Otra reserva del mismo intento ya descontó; esta se deshace entera.
      if (esViolacionDeUnicidad(error)) return true;
      throw error;
    }
  }

  private async reservarEn(
    manager: EntityManager,
    intento: IntentoDeCanje,
    puntos: number
  ): Promise<boolean> {
    const repo = manager.getRepository(CanjeDePuntos);
    const previo = await repo.findOne({
      where: {
        businessId: intento.businessId,
        solicitudId: intento.solicitudId,
      },
      lock: { mode: "pessimistic_write" },
    });

    if (previo && previo.estado !== EstadoDelCanje.DEVUELTO) return true;

    const pudo = await this.clients.redeemLoyaltyPoints(
      intento.clientId,
      intento.businessId,
      puntos,
      manager
    );
    if (!pudo) return false;

    if (previo) {
      previo.estado = EstadoDelCanje.RESERVADO;
      previo.puntos = puntos;
      previo.clientId = intento.clientId;
      await repo.save(previo);
    } else {
      await repo.save(
        repo.create({ ...intento, puntos, estado: EstadoDelCanje.RESERVADO })
      );
    }
    return true;
  }

  /** Devuelve los puntos del intento si siguen reservados. */
  async devolver(businessId: string, solicitudId: string): Promise<boolean> {
    return this.dataSource.transaction(async (manager) => {
      const devuelto = await this.cambiarEstado(
        manager,
        businessId,
        solicitudId,
        EstadoDelCanje.DEVUELTO
      );
      if (!devuelto) return false;

      await this.clients.addLoyaltyPoints(
        devuelto.clientId,
        businessId,
        devuelto.puntos,
        manager
      );
      this.logger.log(
        `Devueltos ${devuelto.puntos} puntos al cliente ${devuelto.clientId} (solicitud ${solicitudId})`
      );
      return true;
    });
  }

  /** Marca gastados los puntos del intento. */
  async confirmar(
    businessId: string,
    solicitudId: string,
    manager: EntityManager
  ): Promise<boolean> {
    const confirmado = await this.cambiarEstado(
      manager,
      businessId,
      solicitudId,
      EstadoDelCanje.CONFIRMADO
    );
    if (!confirmado) {
      // Cobro registrado sobre un canje ya devuelto.
      this.logger.warn(
        `El cobro de la solicitud ${solicitudId} consta, pero su canje no estaba reservado`
      );
    }
    return confirmado !== null;
  }

  /**
   * Confirma o devuelve los canjes reservados hace más de
   * {@link ESPERA_DE_UN_CANJE_MS} según payment; sin respuesta, no los toca.
   */
  async barrer(): Promise<Record<DesenlaceDelBarrido, number>> {
    const recuento = { confirmado: 0, devuelto: 0, pendiente: 0 };
    const huerfanos = await this.dataSource.getRepository(CanjeDePuntos).find({
      where: {
        estado: EstadoDelCanje.RESERVADO,
        createdAt: LessThan(new Date(Date.now() - ESPERA_DE_UN_CANJE_MS)),
      },
      order: { createdAt: "ASC" },
      take: MAXIMO_POR_BARRIDO,
    });

    for (const canje of huerfanos) {
      recuento[await this.revisar(canje)]++;
    }
    return recuento;
  }

  private async revisar(canje: CanjeDePuntos): Promise<DesenlaceDelBarrido> {
    let existe: boolean;
    try {
      const respuesta = await this.http.pedir<{ existe: boolean }>(
        "payment",
        `/internal/payments/por-solicitud/${canje.solicitudId}?businessId=${canje.businessId}`
      );
      existe = respuesta?.existe === true;
    } catch (error) {
      this.logger.warn(
        `No se pudo saber si el cobro de la solicitud ${canje.solicitudId} existe; se revisa en la siguiente pasada: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return "pendiente";
    }

    if (existe) {
      await this.dataSource.transaction((manager) =>
        this.confirmar(canje.businessId, canje.solicitudId, manager)
      );
      return "confirmado";
    }
    await this.devolver(canje.businessId, canje.solicitudId);
    return "devuelto";
  }

  /**
   * Pasa el canje de RESERVADO al estado indicado y devuelve cliente y puntos;
   * null si no estaba reservado.
   */
  private async cambiarEstado(
    manager: EntityManager,
    businessId: string,
    solicitudId: string,
    estado: EstadoDelCanje
  ): Promise<{ clientId: string; puntos: number } | null> {
    const resultado = await manager
      .createQueryBuilder()
      .update(CanjeDePuntos)
      .set({ estado })
      .where("business_id = :businessId", { businessId })
      .andWhere("solicitud_id = :solicitudId", { solicitudId })
      .andWhere("estado = :reservado", {
        reservado: EstadoDelCanje.RESERVADO,
      })
      // TypeORM busca estos nombres entre las propiedades de la entidad; la
      // fila vuelve con los nombres de columna.
      .returning(["clientId", "puntos"])
      .execute();

    const fila = (resultado.raw as { client_id: string; puntos: number }[])[0];
    return fila
      ? { clientId: fila.client_id, puntos: Number(fila.puntos) }
      : null;
  }
}

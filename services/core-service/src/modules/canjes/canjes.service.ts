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

/** Lo que un canje puede seguir reservado antes de que el barrido lo revise. */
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
 * Canjes de puntos con estado. Payment reserva antes de cobrar; el cobro
 * registrado lo confirma por el bus, y el que no llega a registrarse lo
 * devuelve payment en el momento o, si eso falla, el barrido.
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
   * Descuenta los puntos del intento si aún no lo están, y dice si el cliente
   * los tiene. Reservar otra vez el mismo intento no descuenta de nuevo; uno
   * ya devuelto (su cobro falló y se reintenta) vuelve a descontarse.
   */
  async reservar(intento: IntentoDeCanje, puntos: number): Promise<boolean> {
    try {
      return await this.dataSource.transaction((manager) =>
        this.reservarEn(manager, intento, puntos)
      );
    } catch (error) {
      // Otra reserva del mismo intento ganó la carrera: la suya ya descontó, y
      // esta transacción se deshizo entera, descuento incluido.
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

  /**
   * Devuelve los puntos del intento si siguen reservados. Uno confirmado o ya
   * devuelto no se toca: devolver dos veces regalaría puntos.
   */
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

  /** Marca gastados los puntos del intento: su cobro ya consta. */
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
      // Un cobro registrado cuyo canje ya se devolvió dejaría el descuento
      // sin pagar: no debería pasar, porque el barrido pregunta antes.
      this.logger.warn(
        `El cobro de la solicitud ${solicitudId} consta, pero su canje no estaba reservado`
      );
    }
    return confirmado !== null;
  }

  /**
   * Revisa los canjes que llevan más de {@link ESPERA_DE_UN_CANJE_MS}
   * reservados: le pregunta a payment si su cobro existe y lo confirma o lo
   * devuelve. Sin respuesta de payment no se toca: devolver a ciegas regalaría
   * los puntos de un cobro hecho.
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
   * Pasa el canje de RESERVADO al estado indicado en una sola sentencia, y
   * devuelve de quién y cuántos puntos eran; null si no estaba reservado.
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
      .returning(["client_id", "puntos"])
      .execute();

    const fila = (resultado.raw as { client_id: string; puntos: number }[])[0];
    return fila
      ? { clientId: fila.client_id, puntos: Number(fila.puntos) }
      : null;
  }
}

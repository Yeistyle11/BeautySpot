import { Internal } from "@beautyspot/nest-common";
import {
  BadRequestException,
  Controller,
  Get,
  ParseUUIDPipe,
  Query,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { Client } from "../../entities/client.entity";
import { Professional } from "../../entities/professional.entity";
import { Business } from "../../entities/business.entity";
import { BusinessConfig } from "../../entities/business-config.entity";
import { ZONA_POR_DEFECTO } from "@beautyspot/shared-utils";

export interface ResolvedClient {
  name: string;
  email: string;
  phone: string;
  /** Documento de identidad; vacío si el cliente no lo aportó. */
  documento: string;
  /** Cuenta asociada, si la ficha corresponde a un usuario registrado. */
  userId: string | null;
}

export interface ResolvedProfessional {
  name: string;
}

/** Datos fiscales que el negocio configura para emitir sus facturas. */
export interface DatosDeFacturacion {
  nit?: string;
  razonSocial?: string;
  regimen?: string;
  direccionFiscal?: string;
  /** Impuesto con el que factura el negocio, en porcentaje. */
  tasaDeImpuesto?: number;
  /** Prefijo con el que numera sus facturas. */
  serie?: string;
}

export interface ResolvedBusiness {
  name: string;
  address: string;
  phone: string;
  email: string;
  /** Huso en el que el negocio lee sus horas; decide dónde empieza su día. */
  timezone: string;
  /** Vacío mientras el negocio no haya configurado su facturación. */
  facturacion: DatosDeFacturacion;
  /** Vacío mientras el negocio no haya cambiado las reglas de serie. */
  reservas: PoliticaDeReserva;
}

/** Ajustes de reserva que el negocio configura. */
export interface PoliticaDeReserva {
  horasMinimasCancelacion?: number;
}

/** Clave de `business_config` donde viven los datos fiscales del negocio. */
export const CLAVE_FACTURACION = "facturacion";

/** Clave de `business_config` donde viven las reglas de reserva. */
export const CLAVE_RESERVAS = "reservas";

/** Datos resueltos de cliente, profesional y negocio para enriquecer notificaciones/documentos. */
export interface ProfileResolution {
  client: ResolvedClient | null;
  professional: ResolvedProfessional | null;
  business: ResolvedBusiness | null;
}

/**
 * Endpoint interno (protegido por InternalSecretGuard) que traduce ids de
 * cliente, profesional y negocio a sus nombres y datos de contacto.
 */
@Internal()
@Controller("internal/profiles")
export class InternalProfilesController {
  constructor(
    @InjectRepository(Client)
    private readonly clientRepo: Repository<Client>,
    @InjectRepository(Professional)
    private readonly professionalRepo: Repository<Professional>,
    @InjectRepository(Business)
    private readonly businessRepo: Repository<Business>,
    @InjectRepository(BusinessConfig)
    private readonly configRepo: Repository<BusinessConfig>
  ) {}

  /**
   * Resuelve en paralelo los datos de los ids recibidos; cada campo es null si
   * no se pidió o no existe. Cliente y profesional se buscan dentro del negocio:
   * sin él, una ficha de otro negocio se resolvería igual.
   */
  @Get("resolve")
  async resolve(
    @Query("clientId", new ParseUUIDPipe({ optional: true }))
    clientId?: string,
    @Query("professionalId", new ParseUUIDPipe({ optional: true }))
    professionalId?: string,
    @Query("businessId", new ParseUUIDPipe({ optional: true }))
    businessId?: string
  ): Promise<ProfileResolution> {
    if ((clientId || professionalId) && !businessId) {
      throw new BadRequestException(
        "Cliente y profesional se resuelven dentro de un negocio: falta businessId"
      );
    }
    const [client, professional, business] = await Promise.all([
      clientId ? this.resolveClient(clientId, businessId!) : null,
      professionalId
        ? this.resolveProfessional(professionalId, businessId!)
        : null,
      businessId ? this.resolveBusiness(businessId) : null,
    ]);

    return { client, professional, business };
  }

  /**
   * Perfil profesional que el usuario tiene en el negocio, o null si no tiene
   * ninguno. Es lo que decide qué citas puede operar un PROFESSIONAL.
   */
  @Get("professional-by-user")
  async professionalByUser(
    @Query("userId", ParseUUIDPipe) userId: string,
    @Query("businessId", ParseUUIDPipe) businessId: string
  ): Promise<{ id: string } | null> {
    const p = await this.professionalRepo.findOne({
      // Un usuario tiene a lo sumo un perfil activo por negocio; los dados de
      // baja no operan citas.
      where: { userId, businessId, active: true },
      select: ["id"],
    });
    return p ? { id: p.id } : null;
  }

  /** Nombre y datos de contacto e identificación del cliente indicado. */
  private async resolveClient(
    id: string,
    businessId: string
  ): Promise<ResolvedClient | null> {
    const c = await this.clientRepo.findOne({
      where: { id, businessId },
      select: ["name", "email", "phone", "documento", "userId"],
    });
    if (!c) return null;
    // El invitado que reserva sin cuenta no tiene usuario, y sin él no se le
    // puede dejar una notificación dentro de la aplicación.
    return {
      name: c.name,
      email: c.email ?? "",
      phone: c.phone ?? "",
      documento: c.documento ?? "",
      userId: c.userId ?? null,
    };
  }

  private async resolveProfessional(
    id: string,
    businessId: string
  ): Promise<ResolvedProfessional | null> {
    const p = await this.professionalRepo.findOne({
      where: { id, businessId },
      select: ["name"],
    });
    if (!p) return null;
    return { name: p.name };
  }

  /** Nombre, contacto, huso y ajustes configurables del negocio indicado. */
  private async resolveBusiness(id: string): Promise<ResolvedBusiness | null> {
    const [b, ajustes] = await Promise.all([
      this.businessRepo.findOne({
        where: { id },
        select: ["name", "address", "phone", "email", "timezone"],
      }),
      // Los ajustes viven en business_config y no en columnas propias: crecen
      // sin migrar el esquema.
      this.configRepo.find({
        where: [
          { businessId: id, key: CLAVE_FACTURACION },
          { businessId: id, key: CLAVE_RESERVAS },
        ],
      }),
    ]);
    if (!b) return null;

    const valorDe = (clave: string) =>
      ajustes.find((a) => a.key === clave)?.value;

    return {
      name: b.name,
      address: b.address ?? "",
      phone: b.phone ?? "",
      email: b.email ?? "",
      timezone: b.timezone ?? ZONA_POR_DEFECTO,
      facturacion: (valorDe(CLAVE_FACTURACION) as DatosDeFacturacion) ?? {},
      reservas: (valorDe(CLAVE_RESERVAS) as PoliticaDeReserva) ?? {},
    };
  }
}

import { Injectable } from "@nestjs/common";
import { InternalHttpClient } from "@beautyspot/nest-common";
import { ZONA_POR_DEFECTO } from "@beautyspot/shared-utils";

/** Datos legibles de los participantes de una cita, listos para plantillas de correo. */
export interface EnrichedProfileData {
  clientName: string;
  clientEmail: string;
  /** Cuenta del cliente, o null si reservó como invitado sin registrarse. */
  clientUserId: string | null;
  professionalName: string;
  businessName: string;
  businessAddress: string;
  businessPhone: string;
  /** Huso del negocio, para dar las horas donde son. */
  businessTimezone: string;
}

/** Respuesta cruda del core al resolver ids a nombres; cada campo es null si no se pudo. */
interface ProfileResolution {
  client: { name: string; email: string; userId?: string | null } | null;
  professional: { name: string } | null;
  business: {
    name: string;
    address: string;
    phone: string;
    timezone?: string;
  } | null;
}

/**
 * Valores por defecto de un perfil que core no encuentra (una ficha borrada).
 * Si core no responde no se usan: el evento falla y se reintenta.
 */
const FALLBACK = {
  clientName: "Cliente",
  clientEmail: "",
  clientUserId: null,
  professionalName: "Profesional",
  businessName: "BeautySpot",
  businessAddress: "",
  businessPhone: "",
};

/** Datos del cliente y del negocio de un cobro o de un aviso al cliente. */
export interface DatosDeClienteYNegocio {
  clientName: string;
  clientEmail: string;
  clientUserId: string | null;
  businessName: string;
  businessAddress: string;
  businessPhone: string;
}

/**
 * Traduce los ids de una cita (cliente, profesional, negocio) a nombres y datos
 * de contacto consultando al core-service. Si core no responde lanza, para que
 * el evento se reintente en lugar de avisar a nadie o con datos de relleno.
 */
@Injectable()
export class DataEnricherService {
  constructor(private readonly http: InternalHttpClient) {}

  /** Devuelve los datos legibles de los tres participantes de una cita. */
  async enrichAppointmentParticipants(
    clientId: string,
    professionalId: string,
    businessId: string
  ): Promise<EnrichedProfileData> {
    const resolution = await this.resolveProfiles({
      clientId,
      professionalId,
      businessId,
    });

    return {
      clientName: resolution.client?.name ?? FALLBACK.clientName,
      clientEmail: resolution.client?.email ?? FALLBACK.clientEmail,
      clientUserId: resolution.client?.userId ?? FALLBACK.clientUserId,
      professionalName:
        resolution.professional?.name ?? FALLBACK.professionalName,
      businessName: resolution.business?.name ?? FALLBACK.businessName,
      businessAddress: resolution.business?.address ?? FALLBACK.businessAddress,
      businessPhone: resolution.business?.phone ?? FALLBACK.businessPhone,
      businessTimezone: resolution.business?.timezone ?? ZONA_POR_DEFECTO,
    };
  }

  /** El cliente y el negocio en una sola consulta a core. */
  async enrichClientAndBusiness(
    clientId: string,
    businessId: string
  ): Promise<DatosDeClienteYNegocio> {
    const resolution = await this.resolveProfiles({ clientId, businessId });
    return {
      clientName: resolution.client?.name ?? FALLBACK.clientName,
      clientEmail: resolution.client?.email ?? FALLBACK.clientEmail,
      clientUserId: resolution.client?.userId ?? FALLBACK.clientUserId,
      businessName: resolution.business?.name ?? FALLBACK.businessName,
      businessAddress: resolution.business?.address ?? FALLBACK.businessAddress,
      businessPhone: resolution.business?.phone ?? FALLBACK.businessPhone,
    };
  }

  async enrichBusinessData(businessId: string): Promise<{
    businessName: string;
    businessAddress: string;
    businessPhone: string;
  }> {
    const resolution = await this.resolveProfiles({ businessId });
    return {
      businessName: resolution.business?.name ?? FALLBACK.businessName,
      businessAddress: resolution.business?.address ?? FALLBACK.businessAddress,
      businessPhone: resolution.business?.phone ?? FALLBACK.businessPhone,
    };
  }

  /** Correo y nombre de una cuenta, o null si auth no la encuentra. Lanza si auth no responde. */
  async enrichUserContact(
    userId: string
  ): Promise<{ email: string; name: string } | null> {
    return this.http.pedir<{ email: string; name: string }>(
      "auth",
      `/internal/users/${userId}/contacto`,
      { noEncontradoComoNulo: true }
    );
  }

  /** Resuelve los ids indicados en core; cada perfil que no existe vuelve null. */
  private async resolveProfiles(ids: {
    clientId?: string;
    professionalId?: string;
    businessId?: string;
  }): Promise<ProfileResolution> {
    const params = new URLSearchParams();
    if (ids.clientId) params.set("clientId", ids.clientId);
    if (ids.professionalId) params.set("professionalId", ids.professionalId);
    if (ids.businessId) params.set("businessId", ids.businessId);

    const resolucion = await this.http.pedir<ProfileResolution>(
      "core",
      `/internal/profiles/resolve?${params}`
    );

    return resolucion ?? { client: null, professional: null, business: null };
  }
}

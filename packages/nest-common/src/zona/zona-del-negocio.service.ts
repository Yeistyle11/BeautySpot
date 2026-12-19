import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ZONA_POR_DEFECTO } from "@beautyspot/shared-utils";
import { InternalHttpClient } from "../http/internal-http.client";
import {
  RedisCacheService,
  SinCachear,
  sinCachear,
} from "../cache/redis-cache.service";

/** Lo que interesa de `/internal/profiles/resolve` para resolver el huso. */
interface PerfilDelNegocio {
  business: { timezone?: string } | null;
}

const TTL_SEGUNDOS = 3600;

/** Resuelve en qué huso horario opera cada negocio. */
@Injectable()
export class ZonaDelNegocioService {
  private readonly logger = new Logger(ZonaDelNegocioService.name);
  private readonly zonaPorDefecto: string;

  constructor(
    private readonly http: InternalHttpClient,
    private readonly cache: RedisCacheService,
    configService: ConfigService
  ) {
    this.zonaPorDefecto =
      configService.get<string>("BUSINESS_TIMEZONE") ?? ZONA_POR_DEFECTO;
  }

  /** Huso del negocio, cacheado; el de por defecto si no se puede resolver. */
  async de(businessId: string): Promise<string> {
    if (!businessId) return this.zonaPorDefecto;

    return this.cache.remember(`zona:negocio:${businessId}`, TTL_SEGUNDOS, () =>
      this.consultar(businessId)
    );
  }

  /**
   * Olvida el huso cacheado de un negocio; la clave es la misma para todos los
   * servicios que la leen.
   */
  async olvidar(businessId: string): Promise<void> {
    if (!businessId) return;
    await this.cache.del(`zona:negocio:${businessId}`);
  }

  /**
   * Pide el huso a core. Falla en abierto: sin respuesta, el de por defecto,
   * pero sin cachearlo, para que un parpadeo de core no deje al negocio una
   * hora en el día equivocado.
   */
  private async consultar(
    businessId: string
  ): Promise<string | SinCachear<string>> {
    let perfil: PerfilDelNegocio | null;
    try {
      perfil = await this.http.pedir<PerfilDelNegocio>(
        "core",
        `/internal/profiles/resolve?businessId=${businessId}`
      );
    } catch (error) {
      this.logger.warn(
        `No se pudo resolver el huso de ${businessId} (${(error as Error).message}): se usa ${this.zonaPorDefecto} sin cachearlo`
      );
      return sinCachear(this.zonaPorDefecto);
    }

    const zona = perfil?.business?.timezone;
    if (!zona) {
      this.logger.warn(
        `El negocio ${businessId} no tiene huso: se usa ${this.zonaPorDefecto}`
      );
      return sinCachear(this.zonaPorDefecto);
    }

    return zona;
  }
}

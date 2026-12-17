import { Controller, Get, HttpStatus, Inject, Res } from "@nestjs/common";
import { Internal } from "@beautyspot/nest-common";
import type { Response } from "express";
import Redis from "ioredis";
import { ServiceUrlsConfig } from "../../config/service-urls";
import { REDIS_CLIENT } from "../../modules/redis/redis.module";

/**
 * Lo que vale la salud pública ya medida. La ruta no lleva token: sin esto,
 * cada petición anónima dispararía una consulta a cada servicio y a Redis.
 */
export const VIGENCIA_SALUD_PUBLICA_MS = 5000;

/** Lo que se espera a Redis antes de darlo por caído. */
const ESPERA_A_REDIS_MS = 1000;

/** Estado de un backend visto desde el gateway. */
type EstadoDeServicio = "healthy" | "unhealthy" | "unreachable";

/** Lo que responde la salud pública: el estado del conjunto, sin desglose. */
interface SaludPublica {
  status: "healthy" | "degraded";
  timestamp: string;
}

/** Expone /health, con el desglose por servicio detrás del secreto interno. */
@Controller("health")
export class HealthController {
  private medicion?: { hasta: number; resultado: Promise<SaludPublica> };

  constructor(
    private serviceUrls: ServiceUrlsConfig,
    @Inject(REDIS_CLIENT) private redis: Redis
  ) {}

  /**
   * Salud del conjunto, sin decir quién falla. Es una ruta pública y el desglose
   * por servicio dibujaría la topología interna y señalaría al caído; para
   * operar está el detalle de abajo.
   *
   * Degradado responde 503: un monitor externo y el healthcheck de Docker leen
   * el código, no el cuerpo.
   */
  @Get()
  async check(@Res({ passthrough: true }) res?: Response) {
    const salud = await this.saludPublica();
    if (salud.status !== "healthy") {
      res?.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    return salud;
  }

  /**
   * La última medición si sigue vigente; si no, una nueva, compartida por
   * todas las peticiones que lleguen mientras se hace.
   */
  private saludPublica(): Promise<SaludPublica> {
    const ahora = Date.now();
    if (this.medicion && ahora < this.medicion.hasta) {
      return this.medicion.resultado;
    }

    const resultado = this.estadoDeCadaServicio().then(
      (estados): SaludPublica => ({
        status: this.todosSanos(estados) ? "healthy" : "degraded",
        timestamp: new Date().toISOString(),
      })
    );
    this.medicion = { hasta: ahora + VIGENCIA_SALUD_PUBLICA_MS, resultado };
    return resultado;
  }

  /** Igual que el anterior, con el detalle por servicio. Exige el secreto interno. */
  @Internal()
  @Get("detalle")
  async detalle() {
    const estados = await this.estadoDeCadaServicio();

    return {
      status: this.todosSanos(estados) ? "healthy" : "degraded",
      services: Object.fromEntries(estados),
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Consulta el /health de cada microservicio en paralelo, y Redis: sin él el
   * login y la reserva pública fallan cerrados, así que el gateway no está sano
   * aunque los backends sí.
   */
  private async estadoDeCadaServicio(): Promise<
    Array<[string, EstadoDeServicio]>
  > {
    const services = this.serviceUrls.getAll();

    const backends = Promise.all(
      Object.entries(services).map(
        async ([name, url]): Promise<[string, EstadoDeServicio]> => {
          try {
            const response = await fetch(`${url}/health`, {
              signal: AbortSignal.timeout(3000),
            });
            return [name, response.ok ? "healthy" : "unhealthy"];
          } catch {
            return [name, "unreachable"];
          }
        }
      )
    );
    const [estados, redis] = await Promise.all([
      backends,
      this.estadoDeRedis(),
    ]);
    return [...estados, ["redis", redis]];
  }

  /** PING con tope: con Redis caído ioredis encola el comando y no responde. */
  private async estadoDeRedis(): Promise<EstadoDeServicio> {
    let espera: NodeJS.Timeout | undefined;
    try {
      const respuesta = await Promise.race([
        this.redis.ping(),
        new Promise<never>((_, rechazar) => {
          espera = setTimeout(
            () => rechazar(new Error("Redis no responde")),
            ESPERA_A_REDIS_MS
          );
        }),
      ]);
      return respuesta === "PONG" ? "healthy" : "unhealthy";
    } catch {
      return "unreachable";
    } finally {
      clearTimeout(espera);
    }
  }

  /** Solo está sano si lo están todos. */
  private todosSanos(estados: Array<[string, EstadoDeServicio]>): boolean {
    return estados.every(([, status]) => status === "healthy");
  }
}

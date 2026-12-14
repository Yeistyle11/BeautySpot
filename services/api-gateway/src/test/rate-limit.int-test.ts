import { ExecutionContext, HttpException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import Redis from "ioredis";
import { RateLimitGuard } from "../modules/rate-limit/rate-limit.guard";

const VENTANA = 5;
const LIMITE = 3;

/**
 * El limitador contra Redis real: el script Lua (INCR + EXPIRE atómicos), el
 * TTL que fija, la cuenta bajo concurrencia y el cierre de las rutas de
 * credenciales cuando Redis no responde. Los unit tests simulan `eval` y no
 * pueden ver nada de esto.
 */
describe("Integración: límite de peticiones contra Redis", () => {
  let redis: Redis;
  let guard: RateLimitGuard;

  const config = {
    get: (clave: string) =>
      ({
        RATE_LIMIT_AUTH_MAX: LIMITE,
        RATE_LIMIT_PUBLIC_BOOKING_MAX: LIMITE,
        RATE_LIMIT_GENERAL_MAX: LIMITE,
        RATE_LIMIT_WINDOW_SECONDS: VENTANA,
      })[clave],
  } as unknown as ConfigService;

  /** Petición de Express mínima: ruta, IP y cuerpo. */
  const peticion = (
    path: string,
    ip: string,
    body: Record<string, unknown> = {}
  ) => {
    const cabeceras: Record<string, unknown> = {};
    const contexto = {
      switchToHttp: () => ({
        getRequest: () => ({ method: "POST", path, ip, body }),
        getResponse: () => ({
          setHeader: (k: string, v: unknown) => (cabeceras[k] = v),
        }),
      }),
    } as unknown as ExecutionContext;
    return { contexto, cabeceras };
  };

  /** Status con el que responde el guard: 200 si deja pasar. */
  const status = async (g: RateLimitGuard, ctx: ExecutionContext) => {
    try {
      await g.canActivate(ctx);
      return 200;
    } catch (error) {
      if (error instanceof HttpException) return error.getStatus();
      throw error;
    }
  };

  beforeAll(async () => {
    redis = new Redis({
      host: process.env.REDIS_HOST,
      port: Number(process.env.REDIS_PORT),
      password: process.env.REDIS_PASSWORD,
      lazyConnect: true,
      retryStrategy: () => null,
      maxRetriesPerRequest: 1,
    });
    await redis.connect();
    guard = new RateLimitGuard(redis, config);
  });

  beforeEach(async () => {
    const claves = await redis.keys("rate-limit:*");
    if (claves.length) await redis.del(...claves);
  });

  afterAll(async () => {
    await redis?.quit().catch(() => redis.disconnect());
  });

  it("cuenta por IP, deja pasar hasta el límite y rechaza el siguiente con 429", async () => {
    const { contexto, cabeceras } = peticion(
      "/api/v1/core/clients",
      "10.0.0.1"
    );

    const respuestas = [];
    for (let i = 0; i < LIMITE + 1; i++) {
      respuestas.push(await status(guard, contexto));
    }

    expect(respuestas).toEqual([200, 200, 200, 429]);
    expect(cabeceras["Retry-After"]).toBeGreaterThan(0);
    expect(cabeceras["Retry-After"]).toBeLessThanOrEqual(VENTANA);
  });

  // Un INCR seguido de EXPIRE en dos llamadas puede dejar la clave sin
  // caducidad y bloquear la IP para siempre: el script lo hace en una.
  it("el contador nace con la caducidad de la ventana", async () => {
    await status(guard, peticion("/api/v1/core/clients", "10.0.0.2").contexto);

    const ttl = await redis.ttl("rate-limit:ip:10.0.0.2:general");
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(VENTANA);
  });

  it("peticiones simultáneas no se saltan el límite", async () => {
    const { contexto } = peticion("/api/v1/core/clients", "10.0.0.3");

    const respuestas = await Promise.all(
      Array.from({ length: 10 }, () => status(guard, contexto))
    );

    expect(respuestas.filter((s) => s === 200)).toHaveLength(LIMITE);
    expect(await redis.get("rate-limit:ip:10.0.0.3:general")).toBe("10");
  });

  // Rotar de IP no sirve: la cuenta objetivo lleva su propio contador.
  it("en el login cuenta también por la cuenta, aunque cambie la IP", async () => {
    const respuestas = [];
    for (let i = 0; i < LIMITE + 1; i++) {
      const { contexto } = peticion("/api/v1/auth/login", `10.1.0.${i}`, {
        email: " Ana@Correo.Local ",
      });
      respuestas.push(await status(guard, contexto));
    }

    expect(respuestas).toEqual([200, 200, 200, 429]);
    expect(
      await redis.exists("rate-limit:account:login:ana@correo.local")
    ).toBe(1);
  });

  it("pasada la ventana, vuelve a dejar pasar", async () => {
    const corta = new RateLimitGuard(redis, {
      get: (clave: string) =>
        clave === "RATE_LIMIT_WINDOW_SECONDS"
          ? 1
          : clave === "RATE_LIMIT_GENERAL_MAX"
            ? 1
            : undefined,
    } as unknown as ConfigService);
    const { contexto } = peticion("/api/v1/core/clients", "10.0.0.4");

    expect(await status(corta, contexto)).toBe(200);
    expect(await status(corta, contexto)).toBe(429);
    await new Promise((r) => setTimeout(r, 2100));
    expect(await status(corta, contexto)).toBe(200);
  });

  describe("con Redis caído", () => {
    let caido: Redis;
    let sinRedis: RateLimitGuard;

    beforeAll(() => {
      // Un puerto sin nadie escuchando, sin reintentos ni cola offline.
      caido = new Redis({
        host: process.env.REDIS_HOST,
        port: 1,
        lazyConnect: true,
        retryStrategy: () => null,
        maxRetriesPerRequest: 0,
        enableOfflineQueue: false,
      });
      sinRedis = new RateLimitGuard(caido, config);
    });

    afterAll(() => caido.disconnect());

    it("cierra las credenciales con 503", async () => {
      const { contexto } = peticion("/api/v1/auth/login", "10.2.0.1", {
        email: "ana@correo.local",
      });
      expect(await status(sinRedis, contexto)).toBe(503);
    });

    it("cierra la reserva pública con 503", async () => {
      const { contexto } = peticion(
        "/api/v1/booking/public/appointments",
        "10.2.0.1",
        { guestEmail: "ana@correo.local" }
      );
      expect(await status(sinRedis, contexto)).toBe(503);
    });

    it("deja pasar el resto del tráfico", async () => {
      const { contexto } = peticion("/api/v1/core/clients", "10.2.0.1");
      expect(await status(sinRedis, contexto)).toBe(200);
    });
  });
});

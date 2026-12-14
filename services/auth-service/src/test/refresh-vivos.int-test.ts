import { ConfigService } from "@nestjs/config";
import Redis from "ioredis";
import { RefreshTokenStore } from "../modules/auth/refresh-token.store";

const USUARIO = "usuario-int";

/**
 * Los refresh vivos contra Redis real: canjear retira el token de una sola
 * vez (también con dos canjes a la vez), la lista caduca y Redis caído da
 * "indeterminado" y no "reutilizado", que cerraría todas las sesiones.
 */
describe("Integración: refresh tokens vivos en Redis", () => {
  let redis: Redis;
  let almacen: RefreshTokenStore;

  const configDe = (extra: Record<string, unknown> = {}) =>
    ({
      get: (clave: string, porDefecto?: unknown) =>
        (
          ({
            REDIS_HOST: process.env.REDIS_HOST,
            REDIS_PORT: Number(process.env.REDIS_PORT),
            REDIS_PASSWORD: process.env.REDIS_PASSWORD,
            ...extra,
          }) as Record<string, unknown>
        )[clave] ?? porDefecto,
    }) as unknown as ConfigService;

  beforeAll(async () => {
    redis = new Redis({
      host: process.env.REDIS_HOST,
      port: Number(process.env.REDIS_PORT),
      password: process.env.REDIS_PASSWORD,
    });
    almacen = new RefreshTokenStore(configDe());
  });

  beforeEach(() => redis.del(`refreshVivos:${USUARIO}`));

  afterAll(async () => {
    almacen.onModuleDestroy();
    await redis.quit();
  });

  it("un refresh se canjea una vez; el segundo canje es reutilización", async () => {
    await almacen.registrar(USUARIO, "jti-1");

    await expect(almacen.canjear(USUARIO, "jti-1")).resolves.toEqual({
      resultado: "válido",
    });
    await expect(almacen.canjear(USUARIO, "jti-1")).resolves.toEqual({
      resultado: "reutilizado",
    });
  });

  // Dos pestañas que renuevan a la vez con el mismo token: solo una lo gasta.
  it("dos canjes simultáneos del mismo refresh: uno válido y otro reutilizado", async () => {
    await almacen.registrar(USUARIO, "jti-2");

    const canjes = await Promise.all([
      almacen.canjear(USUARIO, "jti-2"),
      almacen.canjear(USUARIO, "jti-2"),
    ]);

    expect(canjes.map((c) => c.resultado).sort()).toEqual([
      "reutilizado",
      "válido",
    ]);
  });

  it("cada dispositivo tiene el suyo: canjear uno no gasta los demás", async () => {
    await almacen.registrar(USUARIO, "movil");
    await almacen.registrar(USUARIO, "portatil");

    await almacen.canjear(USUARIO, "movil");

    await expect(almacen.canjear(USUARIO, "portatil")).resolves.toEqual({
      resultado: "válido",
    });
  });

  it("revocar todos invalida cualquier refresh del usuario", async () => {
    await almacen.registrar(USUARIO, "movil");
    await almacen.registrar(USUARIO, "portatil");

    await almacen.revocarTodos(USUARIO);

    await expect(almacen.canjear(USUARIO, "portatil")).resolves.toEqual({
      resultado: "reutilizado",
    });
  });

  it("la lista caduca con la vigencia del refresh", async () => {
    const corta = new RefreshTokenStore(
      configDe({ REFRESH_TOKEN_TTL_DAYS: 2 })
    );
    await corta.registrar(USUARIO, "jti-3");
    corta.onModuleDestroy();

    const ttl = await redis.ttl(`refreshVivos:${USUARIO}`);
    expect(ttl).toBeGreaterThan(2 * 86400 - 10);
    expect(ttl).toBeLessThanOrEqual(2 * 86400);
  });

  // "reutilizado" revoca todas las sesiones: con Redis caído no se sabe, y
  // cerrar la sesión de todo el mundo por una caída sería peor.
  it("con Redis caído responde indeterminado, no reutilizado", async () => {
    const caido = new RefreshTokenStore(
      configDe({ REDIS_PORT: 1, REDIS_PASSWORD: undefined })
    );

    await expect(caido.canjear(USUARIO, "jti-4")).resolves.toEqual({
      resultado: "indeterminado",
    });
    caido.onModuleDestroy();
  });
});

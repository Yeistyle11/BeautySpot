import type Redis from "ioredis";
import {
  HealthController,
  VIGENCIA_SALUD_PUBLICA_MS,
} from "./health.controller";
import { ServiceUrlsConfig } from "../../config/service-urls";

const urls = {
  auth: "http://localhost:3001",
  core: "http://localhost:3002",
} as unknown as ReturnType<ServiceUrlsConfig["getAll"]>;

const config = () =>
  ({ getAll: jest.fn().mockReturnValue(urls) }) as unknown as ServiceUrlsConfig;

/** Redis que responde PONG, salvo que la prueba diga otra cosa. */
const redisSano = () =>
  ({ ping: jest.fn().mockResolvedValue("PONG") }) as unknown as Redis;

const controlador = (redis: Redis = redisSano()) =>
  new HealthController(config(), redis);

describe("HealthController del gateway", () => {
  const fetchOriginal = global.fetch;

  afterEach(() => {
    global.fetch = fetchOriginal;
  });

  it("agrega el estado de todos los backends cuando responden", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true }) as never;

    const resultado = await controlador().check();

    expect(resultado.status).toBe("healthy");
  });

  // El desglose dibuja la topología interna y señala qué servicio está caído:
  // lo ve quien opera la plataforma, no cualquiera que pase por la ruta.
  it("la salud pública no dice qué servicios hay ni cuál falla", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true }) as never;

    const resultado = await controlador().check();

    expect(resultado).not.toHaveProperty("services");
  });

  it("el detalle sí enumera cada servicio con su estado", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true }) as never;

    const resultado = await controlador().detalle();

    expect(resultado.services).toEqual({
      auth: "healthy",
      core: "healthy",
      redis: "healthy",
    });
  });

  it("consulta el /health de cada servicio", async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true });
    global.fetch = fetchMock as never;

    await controlador().check();

    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:3001/health",
      expect.anything()
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:3002/health",
      expect.anything()
    );
  });

  it("marca unhealthy el servicio que responde con error HTTP", async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false }) as never;

    const resultado = await controlador().detalle();

    expect(resultado.services.core).toBe("unhealthy");
    expect(resultado.status).toBe("degraded");
  });

  // Un servicio caído o que agota el timeout ni siquiera devuelve respuesta: hay
  // que distinguirlo de uno que contesta con error.
  it("marca unreachable el servicio que no contesta", async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValueOnce(new Error("ECONNREFUSED")) as never;

    const resultado = await controlador().detalle();

    expect(resultado.services.core).toBe("unreachable");
    expect(resultado.status).toBe("degraded");
  });

  it("degradado responde 503, para que un monitor lo vea sin leer el cuerpo", async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false }) as never;
    const res = { status: jest.fn() };

    const resultado = await controlador().check(res as never);

    expect(resultado.status).toBe("degraded");
    expect(res.status).toHaveBeenCalledWith(503);
  });

  it("sano no toca el código de respuesta", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true }) as never;
    const res = { status: jest.fn() };

    await controlador().check(res as never);

    expect(res.status).not.toHaveBeenCalled();
  });

  it("sin Redis está degradado aunque los backends respondan", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true }) as never;
    const caido = {
      ping: jest.fn().mockRejectedValue(new Error("ECONNREFUSED")),
    } as unknown as Redis;

    const resultado = await controlador(caido).detalle();

    expect(resultado.services.redis).toBe("unreachable");
    expect(resultado.status).toBe("degraded");
  });

  it("no espera para siempre a un Redis que no contesta", async () => {
    jest.useFakeTimers();
    global.fetch = jest.fn().mockResolvedValue({ ok: true }) as never;
    const colgado = {
      ping: jest.fn().mockReturnValue(new Promise(() => undefined)),
    } as unknown as Redis;

    const pendiente = controlador(colgado).detalle();
    await jest.advanceTimersByTimeAsync(1000);
    const resultado = await pendiente;
    jest.useRealTimers();

    expect(resultado.services.redis).toBe("unreachable");
  });

  it("incluye una marca de tiempo ISO", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true }) as never;

    const resultado = await controlador().check();

    expect(new Date(resultado.timestamp).toISOString()).toBe(
      resultado.timestamp
    );
  });

  describe("caché de la salud pública", () => {
    afterEach(() => jest.useRealTimers());

    // Es una ruta sin token: sin caché, cada visita anónima consultaba a
    // todos los servicios y a Redis.
    it("reutiliza la medición mientras está vigente", async () => {
      const fetchMock = jest.fn().mockResolvedValue({ ok: true });
      global.fetch = fetchMock as never;
      const salud = controlador();

      await salud.check();
      await salud.check();

      expect(fetchMock).toHaveBeenCalledTimes(Object.keys(urls).length);
    });

    it("las peticiones simultáneas comparten una sola medición", async () => {
      const fetchMock = jest.fn().mockResolvedValue({ ok: true });
      global.fetch = fetchMock as never;
      const salud = controlador();

      await Promise.all([salud.check(), salud.check(), salud.check()]);

      expect(fetchMock).toHaveBeenCalledTimes(Object.keys(urls).length);
    });

    it("pasada la vigencia vuelve a medir", async () => {
      jest.useFakeTimers({ now: 0 });
      const fetchMock = jest.fn().mockResolvedValue({ ok: true });
      global.fetch = fetchMock as never;
      const salud = controlador();

      await salud.check();
      jest.setSystemTime(VIGENCIA_SALUD_PUBLICA_MS + 1);
      await salud.check();

      expect(fetchMock).toHaveBeenCalledTimes(2 * Object.keys(urls).length);
    });

    it("el degradado cacheado sigue respondiendo 503", async () => {
      global.fetch = jest.fn().mockResolvedValue({ ok: false }) as never;
      const salud = controlador();
      const res = { status: jest.fn() };

      await salud.check();
      await salud.check(res as never);

      expect(res.status).toHaveBeenCalledWith(503);
    });

    it("el detalle siempre mide de nuevo", async () => {
      const fetchMock = jest.fn().mockResolvedValue({ ok: true });
      global.fetch = fetchMock as never;
      const salud = controlador();

      await salud.detalle();
      await salud.detalle();

      expect(fetchMock).toHaveBeenCalledTimes(2 * Object.keys(urls).length);
    });
  });
});

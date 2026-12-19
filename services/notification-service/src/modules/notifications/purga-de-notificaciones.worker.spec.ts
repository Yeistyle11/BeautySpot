import {
  DIAS_DE_CUALQUIERA,
  DIAS_DE_LEIDAS,
  PurgaDeNotificacionesWorker,
} from "./purga-de-notificaciones.worker";

describe("PurgaDeNotificacionesWorker", () => {
  const config = (valores: Record<string, string> = {}) =>
    ({ get: jest.fn((clave: string) => valores[clave]) }) as never;

  afterEach(() => jest.useRealTimers());

  it("borra con las retenciones por defecto", async () => {
    const query = jest.fn().mockResolvedValue([[], 3]);

    const borradas = await new PurgaDeNotificacionesWorker(
      { query } as never,
      config()
    ).purgar();

    expect(borradas).toBe(3);
    expect(query.mock.calls[0][1].slice(0, 2)).toEqual([
      DIAS_DE_LEIDAS,
      DIAS_DE_CUALQUIERA,
    ]);
  });

  it("toma de la configuración las retenciones válidas", async () => {
    const query = jest.fn().mockResolvedValue([[], 0]);

    await new PurgaDeNotificacionesWorker(
      { query } as never,
      config({
        NOTIFICATIONS_READ_RETENTION_DAYS: "30",
        NOTIFICATIONS_RETENTION_DAYS: "0",
      })
    ).purgar();

    expect(query.mock.calls[0][1].slice(0, 2)).toEqual([
      30,
      DIAS_DE_CUALQUIERA,
    ]);
  });

  it("un fallo queda en el log y no se propaga", async () => {
    const query = jest.fn().mockRejectedValue(new Error("sin conexión"));

    await expect(
      new PurgaDeNotificacionesWorker({ query } as never, config()).purgar()
    ).resolves.toBe(0);
  });

  it("programa la pasada y la para al cerrar; con el interruptor, no", () => {
    jest.useFakeTimers();
    const query = jest.fn().mockResolvedValue([[], 0]);
    const worker = new PurgaDeNotificacionesWorker(
      { query } as never,
      config()
    );
    worker.onModuleInit();
    jest.advanceTimersByTime(6 * 60 * 60 * 1000);
    expect(query).toHaveBeenCalled();
    worker.onModuleDestroy();

    const apagada = jest.fn();
    new PurgaDeNotificacionesWorker(
      { query: apagada } as never,
      config({ NOTIFICATIONS_PURGE_ENABLED: "false" })
    ).onModuleInit();
    jest.advanceTimersByTime(6 * 60 * 60 * 1000);
    expect(apagada).not.toHaveBeenCalled();
  });
});

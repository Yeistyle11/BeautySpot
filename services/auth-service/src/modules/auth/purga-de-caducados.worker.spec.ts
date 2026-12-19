import {
  DIAS_DE_AUDITORIA,
  DIAS_DE_BLOQUEOS_INACTIVOS,
  DIAS_DE_ENLACES_CADUCADOS,
  PurgaDeCaducadosWorker,
} from "./purga-de-caducados.worker";

describe("PurgaDeCaducadosWorker", () => {
  const config = (valores: Record<string, string> = {}) =>
    ({ get: jest.fn((clave: string) => valores[clave]) }) as never;

  afterEach(() => jest.useRealTimers());

  it("pasa a cada tabla sus días de retención", async () => {
    const query = jest.fn().mockResolvedValue([[], 2]);
    const worker = new PurgaDeCaducadosWorker({ query } as never, config());

    const borradas = await worker.purgar();

    expect(borradas).toEqual({
      email_verifications: 2,
      password_resets: 2,
      bloqueos_de_acceso: 2,
      audit_logs: 2,
    });
    const dias = query.mock.calls.map(([, params]) => params[0]);
    expect(dias).toEqual([
      DIAS_DE_ENLACES_CADUCADOS,
      DIAS_DE_ENLACES_CADUCADOS,
      DIAS_DE_BLOQUEOS_INACTIVOS,
      DIAS_DE_AUDITORIA,
    ]);
  });

  it("toma de la configuración los días de auditoría, si son válidos", async () => {
    const query = jest.fn().mockResolvedValue([[], 0]);
    await new PurgaDeCaducadosWorker(
      { query } as never,
      config({ AUDIT_LOGS_RETENTION_DAYS: "730" })
    ).purgar();
    expect(query.mock.calls[3][1][0]).toBe(730);

    query.mockClear();
    await new PurgaDeCaducadosWorker(
      { query } as never,
      config({ AUDIT_LOGS_RETENTION_DAYS: "nunca" })
    ).purgar();
    expect(query.mock.calls[3][1][0]).toBe(DIAS_DE_AUDITORIA);
  });

  it("si una tabla falla, purga las demás", async () => {
    const query = jest
      .fn()
      .mockRejectedValueOnce(new Error("sin conexión"))
      .mockResolvedValue([[], 0]);
    const worker = new PurgaDeCaducadosWorker({ query } as never, config());

    const borradas = await worker.purgar();

    expect(borradas.email_verifications).toBe(0);
    expect(query).toHaveBeenCalledTimes(4);
  });

  it("programa la pasada periódica y la para al cerrar", () => {
    jest.useFakeTimers();
    const query = jest.fn().mockResolvedValue([[], 0]);
    const worker = new PurgaDeCaducadosWorker({ query } as never, config());

    worker.onModuleInit();
    jest.advanceTimersByTime(6 * 60 * 60 * 1000);
    expect(query).toHaveBeenCalled();

    worker.onModuleDestroy();
    query.mockClear();
    jest.advanceTimersByTime(6 * 60 * 60 * 1000);
    expect(query).not.toHaveBeenCalled();
  });

  it("no programa nada con AUTH_PURGE_ENABLED=false", () => {
    jest.useFakeTimers();
    const query = jest.fn();
    const worker = new PurgaDeCaducadosWorker(
      { query } as never,
      config({ AUTH_PURGE_ENABLED: "false" })
    );

    worker.onModuleInit();
    jest.advanceTimersByTime(6 * 60 * 60 * 1000);

    expect(query).not.toHaveBeenCalled();
  });
});

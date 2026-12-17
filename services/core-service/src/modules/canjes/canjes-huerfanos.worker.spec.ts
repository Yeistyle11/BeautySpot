import { CanjesHuerfanosWorker } from "./canjes-huerfanos.worker";

const config = (valores: Record<string, string> = {}) =>
  ({ get: (clave: string) => valores[clave] }) as never;

describe("CanjesHuerfanosWorker", () => {
  afterEach(() => jest.useRealTimers());

  it("una pasada lanza el barrido", async () => {
    const canjes = {
      barrer: jest
        .fn()
        .mockResolvedValue({ confirmado: 1, devuelto: 0, pendiente: 0 }),
    };
    const worker = new CanjesHuerfanosWorker(canjes as never, config());

    await worker.pasada();

    expect(canjes.barrer).toHaveBeenCalledTimes(1);
  });

  // Un barrido lento no debe pisarse con el siguiente: los dos preguntarían a
  // payment por los mismos canjes.
  it("no empieza una pasada mientras la anterior sigue", async () => {
    let terminar!: () => void;
    const canjes = {
      barrer: jest.fn(
        () =>
          new Promise((resolve) => {
            terminar = () =>
              resolve({ confirmado: 0, devuelto: 0, pendiente: 0 });
          })
      ),
    };
    const worker = new CanjesHuerfanosWorker(canjes as never, config());

    const primera = worker.pasada();
    await worker.pasada();
    terminar();
    await primera;

    expect(canjes.barrer).toHaveBeenCalledTimes(1);
  });

  it("pasa cada intervalo configurado y se detiene al cerrar", () => {
    jest.useFakeTimers();
    const canjes = {
      barrer: jest
        .fn()
        .mockResolvedValue({ confirmado: 0, devuelto: 0, pendiente: 0 }),
    };
    const worker = new CanjesHuerfanosWorker(
      canjes as never,
      config({ CANJES_BARRIDO_INTERVAL_MS: "1000" })
    );

    worker.onModuleInit();
    jest.advanceTimersByTime(1000);
    expect(canjes.barrer).toHaveBeenCalledTimes(1);

    worker.onModuleDestroy();
    jest.advanceTimersByTime(5000);
    expect(canjes.barrer).toHaveBeenCalledTimes(1);
  });
});

import { ApiError } from "../api-error";
import { descargarPdf, VIDA_DE_LA_URL_MS } from "../descargar";

describe("descargarPdf", () => {
  const fetchMock = jest.fn();
  const createObjectURL = jest.fn(() => "blob:factura");
  const revokeObjectURL = jest.fn();
  let click: jest.SpyInstance;

  /** Respuesta mínima con la superficie que consume la descarga. */
  const respuesta = (status: number, tipo: string) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ "content-type": tipo }),
    blob: async () => new Blob(["%PDF-1.3"], { type: tipo }),
  });

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    click = jest
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    click.mockRestore();
    jest.clearAllMocks();
  });

  it("guarda el PDF con el nombre indicado", async () => {
    fetchMock.mockResolvedValue(respuesta(200, "application/pdf"));

    await descargarPdf("/payment/invoices/1/pdf", "factura-A-00001.pdf");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/payment/invoices/1/pdf",
      expect.objectContaining({ credentials: "include" })
    );
    expect(click).toHaveBeenCalledTimes(1);
    const enlace = click.mock.contexts[0] as HTMLAnchorElement;
    expect(enlace.download).toBe("factura-A-00001.pdf");
  });

  // BS-183: revocar la URL en el acto y con el enlace fuera del documento
  // cancelaba la descarga en Safari y Firefox.
  it("hace clic con el enlace en el documento y revoca la URL después", async () => {
    jest.useFakeTimers();
    fetchMock.mockResolvedValue(respuesta(200, "application/pdf"));
    let enDocumento = false;
    click.mockImplementation(function (this: HTMLAnchorElement) {
      enDocumento = document.body.contains(this);
    });

    await descargarPdf("/payment/invoices/1/pdf", "factura.pdf");

    expect(enDocumento).toBe(true);
    expect(document.querySelector("a[download]")).toBeNull();
    expect(revokeObjectURL).not.toHaveBeenCalled();
    jest.advanceTimersByTime(VIDA_DE_LA_URL_MS);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:factura");
    jest.useRealTimers();
  });

  it("falla con el estado del gateway cuando la respuesta no es correcta", async () => {
    fetchMock.mockResolvedValue(respuesta(404, "application/json"));

    await expect(
      descargarPdf("/payment/invoices/1/pdf", "factura.pdf")
    ).rejects.toMatchObject({ status: 404 });
    expect(click).not.toHaveBeenCalled();
  });

  it("no guarda como PDF una respuesta correcta que no lo es", async () => {
    fetchMock.mockResolvedValue(respuesta(200, "application/json"));

    await expect(
      descargarPdf("/payment/invoices/1/pdf", "factura.pdf")
    ).rejects.toBeInstanceOf(ApiError);
    expect(click).not.toHaveBeenCalled();
  });
});

import { ConfigService } from "@nestjs/config";
import { HttpException, ServiceUnavailableException } from "@nestjs/common";
import {
  ErrorDeServicioInterno,
  InternalHttpClient,
  esRechazoDeLaPeticion,
} from "./internal-http.client";
import { conContextoPeticion } from "../observability/request-context";

/** Construye el cliente con la configuración indicada. */
function clienteCon(config: Record<string, string> = {}): InternalHttpClient {
  const configService = {
    get: (clave: string, porDefecto?: string) => config[clave] ?? porDefecto,
  } as unknown as ConfigService;
  const cliente = new InternalHttpClient(configService);
  jest.spyOn(cliente["logger"], "warn").mockImplementation(() => undefined);
  return cliente;
}

/** Respuesta simulada de fetch. */
function respuesta(cuerpo: unknown, { status = 200 } = {}): Response {
  const simulada = {
    ok: status >= 200 && status < 300,
    status,
    json: async () => cuerpo,
    clone: () => simulada,
  };
  return simulada as unknown as Response;
}

describe("InternalHttpClient", () => {
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  describe("pedir", () => {
    it("resuelve la URL del servicio y manda el secreto interno", async () => {
      fetchMock.mockResolvedValue(
        respuesta({ success: true, data: { id: 1 } })
      );
      const cliente = clienteCon({
        CORE_SERVICE_URL: "http://core:3002",
        INTERNAL_API_SECRET: "s3creto",
      });

      await cliente.pedir("core", "/internal/algo");

      const [url, opciones] = fetchMock.mock.calls[0];
      expect(url).toBe("http://core:3002/internal/algo");
      expect(opciones.headers["x-internal-secret"]).toBe("s3creto");
    });

    it("usa el puerto local del servicio si no hay variable de entorno", async () => {
      fetchMock.mockResolvedValue(respuesta({ success: true, data: null }));

      await clienteCon().pedir("booking", "/internal/x");

      expect(fetchMock.mock.calls[0][0]).toBe(
        "http://localhost:3003/internal/x"
      );
    });

    it("aplica un tiempo límite a la petición", async () => {
      fetchMock.mockResolvedValue(respuesta({ success: true, data: null }));

      await clienteCon().pedir("core", "/internal/x");

      // Sin límite, un servicio colgado retiene al que espera indefinidamente.
      expect(fetchMock.mock.calls[0][1].signal).toBeDefined();
    });

    it("saca el dato del sobre { success, data }", async () => {
      fetchMock.mockResolvedValue(
        respuesta({ success: true, data: [{ id: "a" }] })
      );

      const datos = await clienteCon().pedir("core", "/internal/x");

      expect(datos).toEqual([{ id: "a" }]);
    });

    it("acepta una respuesta que no venga envuelta", async () => {
      fetchMock.mockResolvedValue(respuesta({ nombre: "Peluquería" }));

      const datos = await clienteCon().pedir("core", "/internal/x");

      expect(datos).toEqual({ nombre: "Peluquería" });
    });

    it("falla si el sobre no trae datos, en vez de propagar un undefined", async () => {
      fetchMock.mockResolvedValue(respuesta({ success: true }));

      await expect(clienteCon().pedir("core", "/internal/x")).rejects.toThrow(
        ServiceUnavailableException
      );
    });

    it("falla si el otro servicio responde con error", async () => {
      fetchMock.mockResolvedValue(respuesta({}, { status: 503 }));

      await expect(clienteCon().pedir("core", "/internal/x")).rejects.toThrow(
        "core-service respondió 503"
      );
    });

    it("propaga el rechazo del otro servicio con su estado y su mensaje", async () => {
      fetchMock.mockResolvedValue(
        respuesta(
          {
            success: false,
            error: {
              code: "VALIDATION_ERROR",
              message: "Alguno de los servicios no está activo",
            },
          },
          { status: 400 }
        )
      );

      const error = await clienteCon()
        .pedir("core", "/internal/x")
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ErrorDeServicioInterno);
      expect((error as HttpException).getStatus()).toBe(400);
      expect((error as HttpException).getResponse()).toEqual({
        error: {
          code: "VALIDATION_ERROR",
          message: "Alguno de los servicios no está activo",
        },
      });
      expect((error as ErrorDeServicioInterno).estado).toBe(400);
      // El detalle técnico queda para los logs.
      expect((error as Error).message).toBe(
        "core-service respondió 400 en /internal/x"
      );
    });

    it("da un mensaje genérico al rechazo que no trae sobre", async () => {
      fetchMock.mockResolvedValue({
        ok: false,
        status: 409,
        json: async () => {
          throw new Error("sin cuerpo");
        },
      } as unknown as Response);

      const error = (await clienteCon()
        .enviar("core", "/internal/x", {})
        .catch((e: unknown) => e)) as HttpException;

      expect(error.getStatus()).toBe(409);
      expect(error.getResponse()).toEqual({
        error: { message: "La operación no se pudo completar" },
      });
    });

    it.each([401, 403, 408, 429, 500, 502])(
      "trata un %i del otro servicio como fallo entre servicios (503)",
      async (estado) => {
        fetchMock.mockResolvedValue(
          respuesta({ error: { message: "No autorizado" } }, { status: estado })
        );

        const error = (await clienteCon()
          .pedir("core", "/internal/x")
          .catch((e: unknown) => e)) as ErrorDeServicioInterno;

        expect(error.getStatus()).toBe(503);
        expect(error.estado).toBe(estado);
      }
    );

    it("falla si no se puede conectar", async () => {
      fetchMock.mockRejectedValue(new Error("ECONNREFUSED"));

      await expect(clienteCon().pedir("core", "/internal/x")).rejects.toThrow(
        ServiceUnavailableException
      );
    });

    it("falla si el cuerpo no es JSON", async () => {
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => {
          throw new Error("Unexpected token");
        },
      } as unknown as Response);

      await expect(clienteCon().pedir("core", "/internal/x")).rejects.toThrow(
        ServiceUnavailableException
      );
    });

    it("devuelve null ante un 404 cuando se pide así", async () => {
      fetchMock.mockResolvedValue(respuesta({}, { status: 404 }));

      const datos = await clienteCon().pedir("core", "/internal/x", {
        noEncontradoComoNulo: true,
      });

      expect(datos).toBeNull();
    });
  });

  describe("servicio caído", () => {
    it("conserva la causa del fallo de red", async () => {
      const causa = new TypeError("fetch failed");
      fetchMock.mockRejectedValue(causa);

      const error = await clienteCon()
        .pedir("core", "/internal/x")
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect((error as Error).cause).toBe(causa);
    });
  });

  describe("rotación del secreto interno", () => {
    const rechazoDelSecreto = () =>
      respuesta(
        {
          success: false,
          error: {
            code: "INTERNAL_SECRET_REJECTED",
            message: "Acceso denegado",
          },
        },
        { status: 403 }
      );
    const conRotacion = () =>
      clienteCon({
        INTERNAL_API_SECRET: "nuevo",
        INTERNAL_API_SECRET_ANTERIOR: "viejo",
      });

    it("si el otro aún no conoce el nuevo, repite con el anterior", async () => {
      fetchMock
        .mockResolvedValueOnce(rechazoDelSecreto())
        .mockResolvedValueOnce(respuesta({ success: true, data: { id: 1 } }));

      await expect(conRotacion().pedir("core", "/internal/x")).resolves.toEqual(
        { id: 1 }
      );
      expect(
        fetchMock.mock.calls.map(([, o]) => o.headers["x-internal-secret"])
      ).toEqual(["nuevo", "viejo"]);
    });

    it("un 403 de la lógica de la ruta no se repite", async () => {
      fetchMock.mockResolvedValue(
        respuesta(
          { success: false, error: { code: "AUTH_FORBIDDEN", message: "No" } },
          { status: 403 }
        )
      );

      await expect(
        conRotacion().enviar("payment", "/internal/x", {})
      ).rejects.toThrow(ErrorDeServicioInterno);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("sin rotación en curso no hay segundo intento", async () => {
      fetchMock.mockResolvedValue(rechazoDelSecreto());

      await expect(
        clienteCon({ INTERNAL_API_SECRET: "nuevo" }).pedir(
          "core",
          "/internal/x"
        )
      ).rejects.toThrow(ErrorDeServicioInterno);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("contexto de la petición", () => {
    // Sin esto la petición dejaba de ser seguible en el primer salto: core
    // inventaba otro id y su log no se podía cruzar con el de booking.
    it("manda el id de la petición en curso", async () => {
      fetchMock.mockResolvedValue(respuesta({ success: true, data: null }));

      await conContextoPeticion({ requestId: "id-del-gateway" }, () =>
        clienteCon().pedir("core", "/internal/x")
      );

      expect(fetchMock.mock.calls[0][1].headers["x-request-id"]).toBe(
        "id-del-gateway"
      );
    });

    it("fuera de una petición no inventa cabeceras", async () => {
      fetchMock.mockResolvedValue(respuesta({ success: true, data: null }));

      await clienteCon().pedir("core", "/internal/x");

      const { headers } = fetchMock.mock.calls[0][1];
      expect(headers["x-request-id"]).toBeUndefined();
      expect(headers["x-deadline"]).toBeUndefined();
    });

    it("reenvía el deadline y recorta la espera a lo que queda", async () => {
      fetchMock.mockResolvedValue(respuesta({ success: true, data: null }));
      const timeout = jest.spyOn(AbortSignal, "timeout");
      const deadline = Date.now() + 1500;

      await conContextoPeticion({ requestId: "r", deadline }, () =>
        clienteCon().pedir("core", "/internal/x")
      );

      expect(fetchMock.mock.calls[0][1].headers["x-deadline"]).toBe(
        String(deadline)
      );
      const espera = timeout.mock.calls[0][0];
      expect(espera).toBeLessThanOrEqual(1500);
      expect(espera).toBeGreaterThan(1000);
      timeout.mockRestore();
    });

    it("con tiempo de sobra respeta el límite propio de la llamada", async () => {
      fetchMock.mockResolvedValue(respuesta({ success: true, data: null }));
      const timeout = jest.spyOn(AbortSignal, "timeout");

      await conContextoPeticion(
        { requestId: "r", deadline: Date.now() + 9000 },
        () => clienteCon().pedir("core", "/internal/x", { timeoutMs: 2000 })
      );

      expect(timeout.mock.calls[0][0]).toBe(2000);
      timeout.mockRestore();
    });

    // El gateway ya respondió 504: llamar solo añadiría carga y efectos que
    // el usuario no verá confirmados.
    it("con el deadline vencido no llama y falla como no disponible", async () => {
      await expect(
        conContextoPeticion({ requestId: "r", deadline: Date.now() - 1 }, () =>
          clienteCon().pedir("core", "/internal/x")
        )
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("enviar", () => {
    it("manda el cuerpo como JSON por POST", async () => {
      fetchMock.mockResolvedValue(
        respuesta({ success: true, data: { id: "c-1" } })
      );

      const datos = await clienteCon().enviar("core", "/internal/clientes", {
        nombre: "Ana",
      });

      const [, opciones] = fetchMock.mock.calls[0];
      expect(opciones.method).toBe("POST");
      expect(opciones.body).toBe('{"nombre":"Ana"}');
      expect(opciones.headers["Content-Type"]).toBe("application/json");
      expect(datos).toEqual({ id: "c-1" });
    });
  });

  describe("pedirBinario", () => {
    it("devuelve el cuerpo tal cual, sin buscar un sobre JSON", async () => {
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        arrayBuffer: async () => new TextEncoder().encode("%PDF-1.7").buffer,
      } as unknown as Response);

      const pdf = await clienteCon({
        PAYMENT_SERVICE_URL: "http://payment:3004",
      }).pedirBinario("payment", "/internal/invoices/f-1/pdf");

      expect(pdf.toString()).toBe("%PDF-1.7");
      expect(fetchMock.mock.calls[0][0]).toBe(
        "http://payment:3004/internal/invoices/f-1/pdf"
      );
    });

    it("falla con el estado del otro servicio si no da un 2xx", async () => {
      fetchMock.mockResolvedValue(respuesta(null, { status: 404 }));

      await expect(
        clienteCon().pedirBinario("payment", "/internal/invoices/x/pdf")
      ).rejects.toMatchObject({ estado: 404 });
    });
  });

  describe("pedirONulo", () => {
    it("devuelve null en lugar de fallar cuando el servicio no responde", async () => {
      fetchMock.mockRejectedValue(new Error("ECONNREFUSED"));

      const datos = await clienteCon().pedirONulo("core", "/internal/x");

      expect(datos).toBeNull();
    });

    it("devuelve el dato con normalidad cuando sí responde", async () => {
      fetchMock.mockResolvedValue(respuesta({ success: true, data: 42 }));

      await expect(
        clienteCon().pedirONulo("core", "/internal/x")
      ).resolves.toBe(42);
    });
  });
});

describe("esRechazoDeLaPeticion", () => {
  it.each([
    [400, true],
    [404, true],
    [409, true],
    [422, true],
    [401, false],
    [403, false],
    [408, false],
    [429, false],
    [500, false],
    [503, false],
  ])("%i → %s", (estado, esperado) => {
    expect(esRechazoDeLaPeticion(estado)).toBe(esperado);
  });
});

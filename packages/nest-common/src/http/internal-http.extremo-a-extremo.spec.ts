import {
  Body,
  ConflictException,
  Controller,
  Get,
  INestApplication,
  NotFoundException,
  Param,
  Post,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import { Internal } from "../decorators/internal.decorator";
import { InternalSecretGuard } from "../guards/internal-secret.guard";
import { HttpExceptionFilter } from "../filters/http-exception.filter";
import { TransformInterceptor } from "../interceptors/transform.interceptor";
import {
  ErrorDeServicioInterno,
  InternalHttpClient,
} from "./internal-http.client";

const SECRETO_VIEJO = "secreto-interno-viejo-0123456789abcdef";
const SECRETO_NUEVO = "secreto-interno-nuevo-0123456789abcdef";

@Internal()
@Controller("internal/fichas")
class FichasInternas {
  @Get(":id")
  una(@Param("id") id: string) {
    if (id === "no-existe") throw new NotFoundException("Ficha no encontrada");
    return { id, nombre: "Ana" };
  }

  @Post()
  crear(@Body() cuerpo: { nombre: string }) {
    if (cuerpo.nombre === "Repetida")
      throw new ConflictException({
        error: {
          code: "FICHA_DUPLICADA",
          message: "Ya hay una ficha con ese nombre",
        },
      });
    return { id: "nueva", ...cuerpo };
  }
}

const configCon = (valores: Record<string, string | undefined>) =>
  ({ get: (clave: string) => valores[clave] }) as unknown as ConfigService;

/**
 * El cliente interno contra un controlador `@Internal` de verdad, con el
 * guard del secreto, el filtro de errores y el interceptor del sobre que usa
 * cada servicio. Los unit tests del cliente simulan `fetch`: aquí se ve que lo
 * que manda un lado es lo que entiende el otro.
 */
describe("InternalHttpClient contra un controlador @Internal real", () => {
  let app: INestApplication;
  let base: string;

  /** Levanta el «servicio» con los secretos que conoce. */
  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      controllers: [FichasInternas],
    }).compile();
    app = modulo.createNestApplication({ logger: false });
    // El servicio aún no rotó: solo conoce el secreto viejo.
    app.useGlobalGuards(
      new InternalSecretGuard(
        configCon({ INTERNAL_API_SECRET: SECRETO_VIEJO }),
        app.get(Reflector)
      )
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    app.useGlobalInterceptors(new TransformInterceptor());
    await app.listen(0, "127.0.0.1");
    base = await app.getUrl();
  });

  afterAll(() => app.close());

  const cliente = (secretos: Record<string, string | undefined>) =>
    new InternalHttpClient(configCon({ CORE_SERVICE_URL: base, ...secretos }));

  it("desenvuelve el sobre { success, data } del otro servicio", async () => {
    await expect(
      cliente({ INTERNAL_API_SECRET: SECRETO_VIEJO }).pedir(
        "core",
        "/internal/fichas/f1"
      )
    ).resolves.toEqual({ id: "f1", nombre: "Ana" });
  });

  it("manda el cuerpo y recibe lo creado", async () => {
    await expect(
      cliente({ INTERNAL_API_SECRET: SECRETO_VIEJO }).enviar(
        "core",
        "/internal/fichas",
        {
          nombre: "Luis",
        }
      )
    ).resolves.toEqual({ id: "nueva", nombre: "Luis" });
  });

  it("con un secreto que el otro no conoce falla con 403", async () => {
    const llamada = cliente({ INTERNAL_API_SECRET: SECRETO_NUEVO }).pedir(
      "core",
      "/internal/fichas/f1"
    );
    await expect(llamada).rejects.toBeInstanceOf(ErrorDeServicioInterno);
    await expect(llamada).rejects.toMatchObject({ estado: 403 });
  });

  // Durante una rotación quien llama ya tiene el nuevo y el otro aún no: el
  // guard rechaza con su propio código y el cliente reintenta con el anterior.
  it("en mitad de una rotación reintenta con el secreto anterior", async () => {
    await expect(
      cliente({
        INTERNAL_API_SECRET: SECRETO_NUEVO,
        INTERNAL_API_SECRET_ANTERIOR: SECRETO_VIEJO,
      }).pedir("core", "/internal/fichas/f1")
    ).resolves.toEqual({ id: "f1", nombre: "Ana" });
  });

  it("un 404 se puede pedir como nulo", async () => {
    const c = cliente({ INTERNAL_API_SECRET: SECRETO_VIEJO });

    await expect(
      c.pedir("core", "/internal/fichas/no-existe", {
        noEncontradoComoNulo: true,
      })
    ).resolves.toBeNull();
    await expect(
      c.pedir("core", "/internal/fichas/no-existe")
    ).rejects.toMatchObject({ estado: 404 });
  });

  // Un 409 es una respuesta del otro servicio, no una caída: viaja con su
  // estado, su código y su mensaje.
  it("un 409 llega como 409 con el código y el mensaje del otro lado", async () => {
    const error = await cliente({ INTERNAL_API_SECRET: SECRETO_VIEJO })
      .enviar("core", "/internal/fichas", { nombre: "Repetida" })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorDeServicioInterno);
    expect((error as ErrorDeServicioInterno).getStatus()).toBe(409);
    expect((error as ErrorDeServicioInterno).getResponse()).toEqual({
      error: {
        code: "FICHA_DUPLICADA",
        message: "Ya hay una ficha con ese nombre",
      },
    });
  });

  it("con el servicio caído responde 503", async () => {
    const caido = new InternalHttpClient(
      configCon({
        CORE_SERVICE_URL: "http://127.0.0.1:1",
        INTERNAL_API_SECRET: SECRETO_VIEJO,
      })
    );

    await expect(
      caido.pedir("core", "/internal/fichas/f1")
    ).rejects.toMatchObject({ status: 503 });
  });
});

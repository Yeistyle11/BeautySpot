import {
  Controller,
  Delete,
  Get,
  INestApplication,
  Post,
} from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as jwt from "jsonwebtoken";
import { Role } from "@beautyspot/shared-types";
import { Internal } from "../decorators/internal.decorator";
import { Public } from "../decorators/public.decorator";
import {
  pedirComo,
  rutasConParametros,
  tokenDePrueba,
} from "./aislamiento-http";

@Controller("clients")
class ClientesDePrueba {
  @Get()
  listar() {
    return [];
  }
  @Get(":id")
  uno() {
    return { ok: true };
  }
  @Post(":id/merge")
  fusionar() {
    return {};
  }
  @Public()
  @Get("publico/:slug")
  publico() {
    return {};
  }
}

@Internal()
@Controller("internal/clients")
class InternoDePrueba {
  @Delete(":id")
  borrar() {
    return {};
  }
}

describe("aislamiento-http", () => {
  let app: INestApplication;

  beforeAll(async () => {
    const modulo = await Test.createTestingModule({
      controllers: [ClientesDePrueba, InternoDePrueba],
    }).compile();
    app = modulo.createNestApplication();
    await app.listen(0, "127.0.0.1");
  });

  afterAll(() => app.close());

  it("lista las rutas con parámetros, sin las internas ni las públicas", () => {
    expect(rutasConParametros(app)).toEqual([
      { metodo: "GET", ruta: "/clients/:id" },
      { metodo: "POST", ruta: "/clients/:id/merge" },
    ]);
  });

  it("firma un token de dueño del negocio", () => {
    const datos = jwt.verify(
      tokenDePrueba("secreto", { usuario: "u1", negocio: "n1" }),
      "secreto"
    ) as jwt.JwtPayload;

    expect(datos).toMatchObject({
      sub: "u1",
      role: Role.OWNER,
      businessIds: ["n1"],
      memberships: [{ businessId: "n1", role: Role.OWNER }],
    });
  });

  it("pide con el token y el negocio y devuelve el status", async () => {
    const base = await app.getUrl();

    await expect(
      pedirComo(base, {
        metodo: "GET",
        url: "/clients/abc",
        token: "t",
        negocio: "n1",
      })
    ).resolves.toEqual({ status: 200, error: undefined });
    await expect(
      pedirComo(base, {
        metodo: "POST",
        url: "/no-existe",
        token: "t",
        negocio: "n1",
        cuerpo: { a: 1 },
      })
    ).resolves.toMatchObject({ status: 404 });
  });
});

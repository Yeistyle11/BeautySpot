import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { MAX_PAGE } from "@beautyspot/shared-utils";
import {
  MAXIMO_A_REORDENAR,
  ReordenarCatalogoDto,
  paginacionDeCatalogo,
} from "./catalogo.dto";

const ID_A = "5f1d7a4e-1c2b-4d3e-8f90-0a1b2c3d4e5f";
const ID_B = "6a2e8b5f-2d3c-4e4f-9a01-1b2c3d4e5f60";

/** Propiedades que la validación rechaza en el cuerpo. */
async function errores(cuerpo: unknown): Promise<string[]> {
  const dto = plainToInstance(ReordenarCatalogoDto, cuerpo);
  return (await validate(dto)).map((e) => e.property);
}

describe("ReordenarCatalogoDto", () => {
  it("acepta una lista de posiciones válida", async () => {
    await expect(
      errores({
        items: [
          { id: ID_A, sortOrder: 0 },
          { id: ID_B, sortOrder: 1 },
        ],
      })
    ).resolves.toEqual([]);
  });

  // Un cuerpo mal formado se rechaza aquí con 400 y no llega al servicio.
  it.each([
    ["sin items", {}],
    ["items que no es una lista", { items: "a" }],
    ["un id que no es uuid", { items: [{ id: "x", sortOrder: 0 }] }],
    ["una posición negativa", { items: [{ id: ID_A, sortOrder: -1 }] }],
    [
      "un id repetido",
      {
        items: [
          { id: ID_A, sortOrder: 0 },
          { id: ID_A, sortOrder: 1 },
        ],
      },
    ],
    [
      "más elementos de los admitidos",
      {
        items: Array.from({ length: MAXIMO_A_REORDENAR + 1 }, (_, i) => ({
          id: ID_A,
          sortOrder: i,
        })),
      },
    ],
  ])("rechaza %s", async (_caso, cuerpo) => {
    await expect(errores(cuerpo)).resolves.toContain("items");
  });
});

describe("paginacionDeCatalogo", () => {
  it("ordena siempre por el orden del negocio", () => {
    expect(paginacionDeCatalogo("2", "10")).toEqual({
      page: 2,
      limit: 10,
      offset: 10,
      sort: "sortOrder",
      order: "ASC",
    });
  });

  // Un valor que no es número da la página por defecto, nunca un OFFSET NaN.
  it("cae en la primera página si la que llega no es un número", () => {
    expect(paginacionDeCatalogo("abc", "xyz")).toMatchObject({
      page: 1,
      limit: 20,
      offset: 0,
    });
  });

  it("no pasa de la página máxima", () => {
    expect(paginacionDeCatalogo("999999").page).toBe(MAX_PAGE);
  });
});

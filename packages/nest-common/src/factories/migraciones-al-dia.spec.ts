import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import * as path from "path";
import {
  exigirMigracionesAlDia,
  leerMigracionesCompiladas,
  migracionesPendientes,
} from "./migraciones-al-dia";

/** Una carpeta como dist/migrations, con dos migraciones compiladas. */
function carpetaDeMigraciones(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "migraciones-"));
  writeFileSync(
    path.join(dir, "1700000000001-Inicial.js"),
    'class Inicial1700000000001 { constructor() { this.name = "Inicial1700000000001"; } up() {} }\nexports.Inicial1700000000001 = Inicial1700000000001;\nexports.ayuda = () => "no soy una migración";\n'
  );
  writeFileSync(
    path.join(dir, "1700000000002-Columna.js"),
    "class Columna1700000000002 { up() {} }\nexports.Columna1700000000002 = Columna1700000000002;\n"
  );
  // Los mapas de fuente y lo que no es .js no son migraciones.
  writeFileSync(path.join(dir, "1700000000002-Columna.js.map"), "{}");
  return dir;
}

const conAplicadas = (nombres: string[]) => ({
  query: jest.fn().mockResolvedValue(nombres.map((name) => ({ name }))),
});

describe("migraciones al día", () => {
  let dir: string;
  beforeEach(() => {
    dir = carpetaDeMigraciones();
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("lee el nombre que TypeORM guarda: el de la propiedad o el de la clase", () => {
    expect(leerMigracionesCompiladas(dir).sort()).toEqual([
      "Columna1700000000002",
      "Inicial1700000000001",
    ]);
  });

  it("sin carpeta no hay nada que comprobar", () => {
    expect(leerMigracionesCompiladas(path.join(dir, "no-existe"))).toEqual([]);
  });

  it("señala las que la base aún no tiene", async () => {
    await expect(
      migracionesPendientes(conAplicadas(["Inicial1700000000001"]), [
        "Inicial1700000000001",
        "Columna1700000000002",
      ])
    ).resolves.toEqual(["Columna1700000000002"]);
  });

  it("sin tabla de migraciones todas están pendientes", async () => {
    const sinTabla = {
      query: jest.fn().mockRejectedValue({ code: "42P01" }),
    };

    await expect(
      migracionesPendientes(sinTabla, ["Inicial1700000000001"])
    ).resolves.toEqual(["Inicial1700000000001"]);
  });

  it("otro fallo de la base no se toma por «sin migraciones»", async () => {
    const caida = {
      query: jest.fn().mockRejectedValue(new Error("ECONNREFUSED")),
    };

    await expect(
      migracionesPendientes(caida, ["Inicial1700000000001"])
    ).rejects.toThrow("ECONNREFUSED");
  });

  it("en producción no deja arrancar con migraciones pendientes", async () => {
    await expect(
      exigirMigracionesAlDia(
        conAplicadas(["Inicial1700000000001"]),
        dir,
        "production"
      )
    ).rejects.toThrow(/1 migración\(es\) sin aplicar: Columna1700000000002/);
  });

  it("en producción arranca si están todas", async () => {
    await expect(
      exigirMigracionesAlDia(
        conAplicadas(["Inicial1700000000001", "Columna1700000000002"]),
        dir,
        "production"
      )
    ).resolves.toBeUndefined();
  });

  it("fuera de producción no consulta nada: el esquema lo pone synchronize", async () => {
    const base = conAplicadas([]);

    await exigirMigracionesAlDia(base, dir, "development");

    expect(base.query).not.toHaveBeenCalled();
  });
});

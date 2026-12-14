import { DataSource } from "typeorm";
import { insertarFila, valorDeRelleno, VIOLA_UNICIDAD } from "./invariantes";

const columna = (data_type: string, column_name = "c") => ({
  column_name,
  data_type,
  udt_name: data_type,
});

describe("valorDeRelleno", () => {
  it.each([
    ["integer", 0],
    ["numeric", 0],
    ["boolean", false],
    ["date", "2026-01-15"],
    ["time without time zone", "10:00"],
    ["jsonb", "{}"],
    ["ARRAY", "{}"],
  ])("rellena %s", (tipo, esperado) => {
    expect(valorDeRelleno(columna(tipo))).toEqual(esperado);
  });

  it("da un uuid distinto cada vez", () => {
    const a = valorDeRelleno(columna("uuid"));
    expect(a).toMatch(/^[0-9a-f-]{36}$/);
    expect(valorDeRelleno(columna("uuid"))).not.toBe(a);
  });

  it("rellena texto con el nombre de la columna, distinto cada vez", () => {
    const a = valorDeRelleno(columna("character varying", "slug"));
    expect(a).toMatch(/^relleno-slug-[0-9a-f]{8}$/);
    expect(valorDeRelleno(columna("character varying", "slug"))).not.toBe(a);
  });

  it("deja los enum para leerlos de la base", () => {
    expect(valorDeRelleno(columna("USER-DEFINED"))).toBeNull();
  });
});

describe("insertarFila", () => {
  /** Base de mentira: columnas obligatorias, enum y el INSERT. */
  const base = (alInsertar: () => Promise<unknown>) => {
    const query = jest.fn(async (sql: string) => {
      if (sql.includes("information_schema"))
        return [
          { column_name: "id", data_type: "uuid", udt_name: "uuid" },
          { column_name: "name", data_type: "text", udt_name: "text" },
          {
            column_name: "status",
            data_type: "USER-DEFINED",
            udt_name: "estado_enum",
          },
        ];
      if (sql.includes("pg_enum")) return [{ valor: "PENDING" }];
      return alInsertar();
    });
    return { ds: { query } as unknown as DataSource, query };
  };

  it("inserta lo dado y rellena el resto de obligatorias", async () => {
    const { ds, query } = base(async () => []);

    await expect(
      insertarFila(ds, "citas", { name: "Ana" })
    ).resolves.toBeNull();

    const [sql, parametros] = query.mock.calls[2] as unknown as [
      string,
      unknown[],
    ];
    expect(sql).toContain('INSERT INTO "citas" ("id", "status", "name")');
    expect(parametros.slice(1)).toEqual(["PENDING", "Ana"]);
  });

  it("devuelve el código y la restricción que rechazó la fila", async () => {
    const { ds } = base(async () => {
      throw Object.assign(new Error("dup"), {
        driverError: { code: VIOLA_UNICIDAD, constraint: "uq_x" },
      });
    });

    await expect(insertarFila(ds, "citas", {})).resolves.toEqual({
      code: VIOLA_UNICIDAD,
      constraint: "uq_x",
    });
  });

  it("relanza lo que no es un error de Postgres", async () => {
    const { ds } = base(async () => {
      throw new Error("sin conexión");
    });

    await expect(insertarFila(ds, "citas", {})).rejects.toThrow("sin conexión");
  });
});

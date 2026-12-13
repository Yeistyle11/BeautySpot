import { RegistroSinParametros } from "./registro-sin-parametros";

describe("RegistroSinParametros", () => {
  const SQL = 'INSERT INTO "password_resets" ("token_hash") VALUES ($1)';
  const SECRETO = "token-crudo-de-reseteo";
  let error: jest.SpyInstance;
  let warn: jest.SpyInstance;
  let salida: jest.SpyInstance;

  beforeEach(() => {
    error = jest.spyOn(console, "error").mockImplementation(() => undefined);
    warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    salida = jest.spyOn(process.stdout, "write").mockImplementation(() => true);
  });
  afterEach(() => jest.restoreAllMocks());

  const todoLoEscrito = () =>
    [...error.mock.calls, ...warn.mock.calls, ...salida.mock.calls]
      .flat()
      .join("\n");

  it("una consulta fallida registra el SQL y el error, no los parámetros", () => {
    new RegistroSinParametros(["error"]).logQueryError(
      "duplicate key value violates unique constraint",
      SQL,
      [SECRETO]
    );

    // TypeORM manda los fallos de consulta al nivel warn.
    expect(warn).toHaveBeenCalled();
    expect(todoLoEscrito()).toContain("password_resets");
    expect(todoLoEscrito()).toContain("duplicate key");
    expect(todoLoEscrito()).not.toContain(SECRETO);
  });

  it("una consulta lenta registra el SQL y el tiempo, no los parámetros", () => {
    new RegistroSinParametros(["warn"]).logQuerySlow(1500, SQL, [SECRETO]);

    expect(warn).toHaveBeenCalled();
    expect(todoLoEscrito()).toContain("1500");
    expect(todoLoEscrito()).not.toContain(SECRETO);
  });

  it("con el registro de consultas activado tampoco los escribe", () => {
    new RegistroSinParametros(["query"]).logQuery(SQL, [SECRETO]);

    expect(todoLoEscrito()).toContain("password_resets");
    expect(todoLoEscrito()).not.toContain(SECRETO);
  });

  it("respeta los niveles: sin 'query' no escribe consultas", () => {
    new RegistroSinParametros(["error", "warn"]).logQuery(SQL, [SECRETO]);

    expect(todoLoEscrito()).toBe("");
  });
});

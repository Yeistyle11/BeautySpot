import * as jwt from "jsonwebtoken";
import {
  secretosJwtVigentes,
  secretosVigentes,
  verificarConAlguno,
} from "./secretos-vigentes";

const ACTUAL = "secreto-actual-con-longitud-suficiente-32";
const ANTERIOR = "secreto-anterior-con-longitud-suficiente-3";

const config = (valores: Record<string, string>) => ({
  get: <T>(clave: string) => valores[clave] as T | undefined,
});

describe("secretos vigentes", () => {
  it("sin rotación solo vale el actual", () => {
    expect(secretosVigentes(config({ X: "a" }), "X")).toEqual(["a"]);
  });

  it("en rotación valen el actual y el anterior, en ese orden", () => {
    expect(secretosVigentes(config({ X: "a", X_ANTERIOR: "b" }), "X")).toEqual([
      "a",
      "b",
    ]);
  });

  it("un anterior vacío es lo mismo que no tenerlo", () => {
    expect(
      secretosJwtVigentes(config({ JWT: ACTUAL, JWT_ANTERIOR: "" }), "JWT")
    ).toEqual([ACTUAL]);
  });

  it("verifica un token firmado con el anterior", () => {
    const token = jwt.sign({ sub: "u1" }, ANTERIOR);

    expect(verificarConAlguno(token, [ACTUAL, ANTERIOR])).toMatchObject({
      sub: "u1",
    });
  });

  it("si ninguno lo acepta, propaga el error del actual", () => {
    const token = jwt.sign({ sub: "u1" }, "otro-secreto-que-nadie-conoce-32");

    expect(() => verificarConAlguno(token, [ACTUAL, ANTERIOR])).toThrow(
      jwt.JsonWebTokenError
    );
  });

  it("no acepta otro algoritmo que HS256", () => {
    const token = jwt.sign({ sub: "u1" }, ACTUAL, { algorithm: "HS512" });

    expect(() => verificarConAlguno(token, [ACTUAL])).toThrow(
      "invalid algorithm"
    );
  });

  it("sin secretos no verifica nada", () => {
    expect(() => verificarConAlguno("x", [])).toThrow(jwt.JsonWebTokenError);
  });
});

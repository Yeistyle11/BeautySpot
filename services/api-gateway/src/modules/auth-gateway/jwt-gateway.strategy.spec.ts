import { ConfigService } from "@nestjs/config";
import * as jwt from "jsonwebtoken";
import { JwtGatewayStrategy, secretoDelToken } from "./jwt-gateway.strategy";

const ACTUAL = "secreto-actual-con-longitud-suficiente-32";
const ANTERIOR = "secreto-anterior-con-longitud-suficiente-3";

const config = (valores: Record<string, string>) =>
  ({ get: (clave: string) => valores[clave] }) as unknown as ConfigService;

describe("JwtGatewayStrategy", () => {
  it("elige el secreto con que se firmó el token", () => {
    const viejo = jwt.sign({ sub: "u1" }, ANTERIOR);
    const nuevo = jwt.sign({ sub: "u1" }, ACTUAL);

    expect(secretoDelToken(viejo, [ACTUAL, ANTERIOR])).toBe(ANTERIOR);
    expect(secretoDelToken(nuevo, [ACTUAL, ANTERIOR])).toBe(ACTUAL);
  });

  // La caducidad la mira passport después; aquí solo se elige la clave.
  it("elige la clave aunque el token haya caducado", () => {
    const caducado = jwt.sign({ sub: "u1", exp: 1 }, ANTERIOR);

    expect(secretoDelToken(caducado, [ACTUAL, ANTERIOR])).toBe(ANTERIOR);
  });

  it("con una firma desconocida devuelve el actual, y passport la rechaza", () => {
    const ajeno = jwt.sign({ sub: "u1" }, "otro-secreto-que-nadie-conoce-32");

    expect(secretoDelToken(ajeno, [ACTUAL, ANTERIOR])).toBe(ACTUAL);
  });

  it("no arranca con un secreto anterior débil", () => {
    expect(
      () =>
        new JwtGatewayStrategy(
          config({ JWT_SECRET: ACTUAL, JWT_SECRET_ANTERIOR: "corto" })
        )
    ).toThrow("JWT_SECRET_ANTERIOR es demasiado corto");
  });

  it("no arranca sin JWT_SECRET", () => {
    expect(() => new JwtGatewayStrategy(config({}))).toThrow(
      "JWT_SECRET no está configurado"
    );
  });
});

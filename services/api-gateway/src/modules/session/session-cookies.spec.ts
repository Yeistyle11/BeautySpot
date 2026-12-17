import type { Request } from "express";
import { leerCookie } from "./session-cookies";

/** Petición con la cabecera Cookie indicada. */
const conCookie = (cookie?: string) =>
  ({ headers: cookie === undefined ? {} : { cookie } }) as unknown as Request;

describe("leerCookie", () => {
  it("devuelve el valor decodificado de la cookie pedida", () => {
    expect(leerCookie(conCookie("a=1; bs_access=x%20y"), "bs_access")).toBe(
      "x y"
    );
  });

  it("sin la cookie devuelve undefined", () => {
    expect(leerCookie(conCookie("a=1"), "bs_access")).toBeUndefined();
    expect(leerCookie(conCookie(), "bs_access")).toBeUndefined();
  });

  // decodeURIComponent lanza con un "%" suelto: antes eso era un 500 en
  // cualquier ruta, ahora cuenta como no traer sesión.
  it("una cookie mal codificada cuenta como ausente", () => {
    expect(leerCookie(conCookie("bs_access=%"), "bs_access")).toBeUndefined();
    expect(
      leerCookie(conCookie("bs_access=%E0%A4%A"), "bs_access")
    ).toBeUndefined();
  });
});

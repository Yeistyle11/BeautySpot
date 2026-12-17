import { redondearAPesos } from "./dinero";

describe("redondearAPesos", () => {
  it("deja el importe a céntimos", () => {
    expect(redondearAPesos(10.456)).toBe(10.46);
    expect(redondearAPesos(10.454)).toBe(10.45);
  });

  // Sin redondear, 0.1 + 0.2 - 0.3 da 5.55e-17: la caja pedía un motivo
  // para un descuadre que no existe.
  it("absorbe el error de la coma flotante", () => {
    expect(redondearAPesos(0.1 + 0.2 - 0.3)).toBe(0);
    expect(redondearAPesos(0.1 + 0.2)).toBe(0.3);
  });

  it("redondea bien el medio céntimo que la coma flotante guarda por debajo", () => {
    expect(redondearAPesos(1.005)).toBe(1.01);
  });

  it("respeta los negativos y el cero", () => {
    expect(redondearAPesos(-2.5)).toBe(-2.5);
    expect(redondearAPesos(0)).toBe(0);
  });
});

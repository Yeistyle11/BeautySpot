import { citasQuePuedeOperar, type Appointment } from "../schemas";

const cita = (
  professionalId: string,
  lineas: (string | null)[] = []
): Appointment =>
  ({
    professionalId,
    appointmentServices: lineas.map((p) => ({ professionalId: p })),
  }) as unknown as Appointment;

const EQUIPO = [
  { id: "pro-ana", name: "Ana", userId: "user-ana" },
  { id: "pro-beto", name: "Beto", userId: "user-beto" },
];

describe("citasQuePuedeOperar", () => {
  it("quien no es profesional opera todas", () => {
    expect(
      citasQuePuedeOperar("RECEPTIONIST", "user-x", EQUIPO)
    ).toBeUndefined();
  });

  it("el profesional opera las que atiende y aquellas donde tiene una línea", () => {
    const puede = citasQuePuedeOperar("PROFESSIONAL", "user-ana", EQUIPO)!;

    expect(puede(cita("pro-ana"))).toBe(true);
    expect(puede(cita("pro-beto", ["pro-ana"]))).toBe(true);
    expect(puede(cita("pro-beto", [null]))).toBe(false);
  });

  it("sin perfil vinculado no opera ninguna", () => {
    const puede = citasQuePuedeOperar("PROFESSIONAL", "user-sin-perfil", [
      ...EQUIPO,
      { id: "pro-suelto", name: "Sin cuenta", userId: null },
    ])!;

    expect(puede(cita("pro-suelto"))).toBe(false);
  });
});

/**
 * `pedir` simulado para las pruebas de integración: core responde que las
 * fichas por las que se pregunta son del negocio, y el resto de consultas
 * (la cita a booking) devuelven lo que diga la prueba.
 */
export function pedirSimulado(
  resto: () => unknown = () => undefined
): jest.Mock {
  return jest.fn(async (_servicio: string, ruta: string) => {
    if (ruta.startsWith("/internal/clients/names")) {
      const ids = new URLSearchParams(ruta.split("?")[1]).get("ids") ?? "";
      return ids.split(",").map((id) => ({ id }));
    }
    return resto();
  });
}

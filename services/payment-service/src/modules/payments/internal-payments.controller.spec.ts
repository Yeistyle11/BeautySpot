import { InternalPaymentsController } from "./internal-payments.controller";

const NEGOCIO = "11111111-1111-4111-8111-111111111111";
const SOLICITUD = "22222222-2222-4222-8222-222222222222";

describe("InternalPaymentsController", () => {
  // Core pregunta antes de devolver los puntos de un canje reservado: un sí
  // los da por gastados, un no los devuelve.
  it.each([true, false])(
    "responde si el intento de cobro existe (%s)",
    async (existe) => {
      const payments = {
        existeCobroDeLaSolicitud: jest.fn().mockResolvedValue(existe),
      };
      const controller = new InternalPaymentsController(payments as never);

      await expect(
        controller.porSolicitud(SOLICITUD, NEGOCIO)
      ).resolves.toEqual({ existe });
      expect(payments.existeCobroDeLaSolicitud).toHaveBeenCalledWith(
        NEGOCIO,
        SOLICITUD
      );
    }
  );
});

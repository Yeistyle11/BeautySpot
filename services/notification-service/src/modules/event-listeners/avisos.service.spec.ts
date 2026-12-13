import { NotificationType } from "@beautyspot/shared-types";
import { CorreoSinDestinatario } from "../emails/email.service";
import { AvisosService } from "./avisos.service";
import { crearEntornoDeListeners } from "./listeners.fixtures";

describe("AvisosService", () => {
  let avisos: AvisosService;
  let amqp: { publish: jest.Mock };
  let notificaciones: { create: jest.Mock };

  beforeEach(async () => {
    const entorno = await crearEntornoDeListeners();
    avisos = entorno.modulo.get(AvisosService);
    amqp = entorno.amqp as unknown as { publish: jest.Mock };
    notificaciones = entorno.notificaciones;
  });

  afterEach(() => jest.clearAllMocks());

  describe("intentarCorreo", () => {
    it("relanza si no se puede encolar, para que el evento se reintente", async () => {
      await expect(
        avisos.intentarCorreo("prueba", () =>
          Promise.reject(new Error("Redis caído"))
        )
      ).rejects.toThrow("Redis caído");
    });

    it("omite sin fallar el correo que no tiene destinatario", async () => {
      await expect(
        avisos.intentarCorreo("prueba", () =>
          Promise.reject(new CorreoSinDestinatario("plantilla"))
        )
      ).resolves.toBeUndefined();
    });
  });

  it("la traza del correo encolado no tumba el evento si no se publica", async () => {
    amqp.publish.mockRejectedValue(new Error("canal cerrado"));

    await expect(
      avisos.emitEmailQueuedEvent("job-1", "a@b.co", "plantilla", "Asunto")
    ).resolves.toBeUndefined();
  });

  it("escribe la notificación con el manager que se le pasa", async () => {
    const manager = { soy: "otro manager" };

    await avisos.avisarEnLaApp(
      "user-1",
      "biz-1",
      NotificationType.APPOINTMENT_CREATED,
      "t",
      "m",
      undefined,
      manager as never
    );

    expect(notificaciones.create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "user-1" }),
      manager
    );
  });
});

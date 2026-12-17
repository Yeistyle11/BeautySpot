import { Controller, Get, Param, ParseUUIDPipe, Query } from "@nestjs/common";
import { Internal } from "@beautyspot/nest-common";
import { PaymentsService } from "./payments.service";

/** Cobros para otros servicios (`x-internal-secret`). */
@Internal()
@Controller("internal/payments")
export class InternalPaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  /**
   * Si el intento de cobro llegó a registrarse. Core lo pregunta antes de
   * devolver los puntos de un canje que se quedó reservado.
   */
  @Get("por-solicitud/:solicitudId")
  async porSolicitud(
    @Param("solicitudId", ParseUUIDPipe) solicitudId: string,
    @Query("businessId", ParseUUIDPipe) businessId: string
  ): Promise<{ existe: boolean }> {
    return {
      existe: await this.payments.existeCobroDeLaSolicitud(
        businessId,
        solicitudId
      ),
    };
  }
}

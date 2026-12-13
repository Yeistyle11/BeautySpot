import { Injectable, Logger } from "@nestjs/common";
import { RabbitSubscribe } from "@golevelup/nestjs-rabbitmq";
import { ProcessedEventsStore, suscripcion } from "@beautyspot/nest-common";
import { NotificationType } from "@beautyspot/shared-types";
import {
  ReviewCreatedEvent,
  ClientBirthdayEvent,
  EventNames,
} from "@beautyspot/event-types";
import { EmailService } from "../emails/email.service";
import { DataEnricherService } from "../data-enricher/data-enricher.service";
import { AvisosService } from "./avisos.service";

/**
 * La relación con el cliente fuera de la cita y del cobro: la reseña que deja y
 * la felicitación de su cumpleaños.
 */
@Injectable()
export class ClienteListeners {
  private readonly logger = new Logger(ClienteListeners.name);

  constructor(
    private readonly emailService: EmailService,
    private readonly processedEvents: ProcessedEventsStore,
    private readonly dataEnricher: DataEnricherService,
    private readonly avisos: AvisosService
  ) {}

  /**
   * Avisa al negocio de que le han dejado una resena, solo dentro de la
   * aplicacion.
   */
  @RabbitSubscribe(
    suscripcion("notification", EventNames.MARKETPLACE_REVIEW_CREATED)
  )
  async handleReviewCreated(event: ReviewCreatedEvent) {
    const { reviewId, businessId, rating, comment } = event.payload;

    this.logger.log(`Reseña recibida: ${reviewId}`);

    try {
      await this.processedEvents.once(
        event,
        "notification:reseña",
        async (manager) => {
          await this.avisos.avisarAlNegocio(
            businessId,
            NotificationType.REVIEW_RECEIVED,
            "Nueva reseña",
            `Tu negocio recibió una reseña de ${rating} ${
              rating === 1 ? "estrella" : "estrellas"
            }.`,
            { reviewId, rating, comment },
            manager
          );
        }
      );
    } catch (error) {
      this.avisos.logError("reseña", error);
    }
  }

  /**
   * Felicita al cliente el dia de su cumpleanos, por correo y dentro de la
   * aplicacion. El correo sale aunque no tenga cuenta.
   */
  @RabbitSubscribe(suscripcion("notification", EventNames.CORE_CLIENT_BIRTHDAY))
  async handleClientBirthday(event: ClientBirthdayEvent) {
    const { clientId, businessId, name, email, year } = event.payload;

    this.logger.log(`Cumpleaños del cliente: ${clientId}`);

    try {
      await this.processedEvents.once(
        event,
        "notification:cumpleaños",
        async (manager) => {
          const { clientUserId, ...businessData } =
            await this.dataEnricher.enrichClientAndBusiness(
              clientId,
              businessId
            );

          await this.avisos.avisarEnLaApp(
            clientUserId,
            businessId,
            NotificationType.BIRTHDAY,
            "¡Feliz cumpleaños!",
            `En ${businessData.businessName} te deseamos un feliz día.`,
            { clientId, year },
            manager
          );

          // El correo va al final: si algo falla antes, el reintento no lo
          // manda dos veces.
          if (email) {
            const { jobId, subject } =
              await this.emailService.queueBirthdayGreeting(email, {
                clientName: name,
                businessName: businessData.businessName,
                businessAddress: businessData.businessAddress,
                businessPhone: businessData.businessPhone,
              });

            await this.avisos.emitEmailQueuedEvent(
              jobId,
              email,
              "birthday-greeting",
              subject
            );
          }
        }
      );
    } catch (error) {
      this.avisos.logError("cumpleaños", error);
    }
  }
}

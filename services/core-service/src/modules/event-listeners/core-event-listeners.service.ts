import { Injectable, Logger } from "@nestjs/common";
import { RabbitSubscribe } from "@golevelup/nestjs-rabbitmq";
import { ProcessedEventsStore, suscripcion } from "@beautyspot/nest-common";
import {
  AppointmentCompletedEvent,
  AppointmentNoShowedEvent,
  PointsRedeemedEvent,
  UserProfileUpdatedEvent,
  EventNames,
} from "@beautyspot/event-types";
import { ClientsService } from "../clients/clients.service";
import { CanjesService } from "../canjes/canjes.service";

/** Aplica al cliente los efectos que otros servicios provocan sobre su ficha. */
@Injectable()
export class CoreEventListeners {
  private readonly logger = new Logger(CoreEventListeners.name);

  constructor(
    private readonly clients: ClientsService,
    private readonly processedEvents: ProcessedEventsStore,
    private readonly canjes: CanjesService
  ) {}

  /** Copia a todas las fichas de la cuenta los datos de su perfil. */
  @RabbitSubscribe(suscripcion("core", EventNames.AUTH_USER_PROFILE_UPDATED))
  async handleUserProfileUpdated(
    event: UserProfileUpdatedEvent
  ): Promise<void> {
    const { userId, name, phone, birthDate } = event.payload;
    const fichas = await this.clients.copiarDatosDeLaCuenta(userId, {
      name,
      phone,
      birthDate,
    });
    this.logger.log(`Datos de la cuenta ${userId} copiados a ${fichas} fichas`);
  }

  /**
   * Acredita al cliente los puntos que la cita atendida genero, dentro de
   * `once` y compartiendo transaccion con la marca de procesado.
   */
  @RabbitSubscribe(
    suscripcion("core", EventNames.BOOKING_APPOINTMENT_COMPLETED)
  )
  async handleAppointmentCompleted(
    event: AppointmentCompletedEvent
  ): Promise<void> {
    const { appointmentId, clientId, businessId, pointsEarned } = event.payload;

    if (!pointsEarned || pointsEarned <= 0) {
      this.logger.debug(
        `La cita ${appointmentId} no genero puntos: no hay nada que acreditar`
      );
      return;
    }

    await this.processedEvents.once(
      event,
      "core:puntos de fidelidad",
      async (manager) => {
        await this.clients.addLoyaltyPoints(
          clientId,
          businessId,
          pointsEarned,
          manager
        );
      }
    );

    this.logger.log(
      `Acreditados ${pointsEarned} puntos al cliente ${clientId} por la cita ${appointmentId}`
    );
  }

  /**
   * Confirma el canje: el cobro que gastaba los puntos ya consta. El saldo lo
   * descontó la reserva previa al cobro; aquí solo se marca que no hay nada
   * que devolver.
   */
  @RabbitSubscribe(suscripcion("core", EventNames.PAYMENT_POINTS_REDEEMED))
  async handlePointsRedeemed(event: PointsRedeemedEvent): Promise<void> {
    const { paymentId, businessId, solicitudId, points } = event.payload;

    await this.processedEvents.once(
      event,
      "core:canje confirmado",
      async (manager) => {
        await this.canjes.confirmar(businessId, solicitudId, manager);
      }
    );

    this.logger.log(
      `Canjeados ${points} puntos en el cobro ${paymentId} (solicitud ${solicitudId})`
    );
  }

  /** Suma una falta al cliente que no se presentó. */
  @RabbitSubscribe(
    suscripcion("core", EventNames.BOOKING_APPOINTMENT_NO_SHOWED)
  )
  async handleAppointmentNoShowed(
    event: AppointmentNoShowedEvent
  ): Promise<void> {
    const { clientId, businessId } = event.payload;

    await this.processedEvents.once(
      event,
      "core:falta del cliente",
      async (manager) => {
        await this.clients.addNoShow(clientId, businessId, manager);
      }
    );
  }
}

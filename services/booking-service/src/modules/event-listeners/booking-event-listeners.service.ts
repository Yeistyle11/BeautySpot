import { Injectable, Logger } from "@nestjs/common";
import { RabbitSubscribe } from "@golevelup/nestjs-rabbitmq";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import {
  BusinessConfigUpdatedEvent,
  BusinessHoursUpdatedEvent,
  BusinessUpdatedEvent,
  ClientMergedEvent,
  ProfessionalCreatedEvent,
  EventNames,
} from "@beautyspot/event-types";
import {
  ProcessedEventsStore,
  ZonaDelNegocioService,
  suscripcion,
} from "@beautyspot/nest-common";
import { AvailabilityService } from "../availability/availability.service";
import { HorarioDelNegocioService } from "../appointments/horario-del-negocio.service";
import { PoliticaDeReservaService } from "../appointments/politica-de-reserva.service";
import { Appointment } from "../../entities/appointment.entity";

/** Escucha eventos de RabbitMQ que afectan a las reservas (altas, pagos y recordatorios). */
@Injectable()
export class BookingEventListeners {
  private readonly logger = new Logger(BookingEventListeners.name);

  constructor(
    private readonly availabilityService: AvailabilityService,
    private readonly processedEvents: ProcessedEventsStore,
    private readonly zonas: ZonaDelNegocioService,
    private readonly horarios: HorarioDelNegocioService,
    private readonly politicas: PoliticaDeReservaService,
    @InjectRepository(Appointment)
    private readonly apptRepo: Repository<Appointment>
  ) {}

  /**
   * Al crearse un profesional, le inicializa una disponibilidad semanal por
   * defecto (L-D, 09:00–18:00), una sola vez: {@link ProcessedEventsStore}
   * evita que una reentrega pise los horarios que el negocio haya ajustado.
   */
  @RabbitSubscribe(suscripcion("booking", EventNames.CORE_PROFESSIONAL_CREATED))
  async handleProfessionalCreated(event: ProfessionalCreatedEvent) {
    this.logger.log(`Profesional creado: ${event.payload.professionalId}`);
    try {
      const { professionalId, businessId } = event.payload;

      const weeklySlots = Array.from({ length: 7 }, (_, day) => ({
        dayOfWeek: day,
        startTime: "09:00",
        endTime: "18:00",
      }));

      const aplicado = await this.processedEvents.once(
        event,
        "booking:disponibilidad-inicial",
        async () => {
          await this.availabilityService.replaceWeekly(
            businessId,
            professionalId,
            weeklySlots
          );
        }
      );

      this.logger.log(
        aplicado
          ? `Disponibilidad semanal creada para profesional ${professionalId}`
          : `Disponibilidad de ${professionalId} ya inicializada, se ignora`
      );
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : "Error desconocido";
      const errorStack = error instanceof Error ? error.stack : undefined;
      this.logger.error(
        `Error creando disponibilidad: ${errorMessage}`,
        errorStack
      );
      // Se relanza para que el mensaje se reintente y, si sigue fallando,
      // acabe en la cola de fallidos. Darlo por consumido dejaría al profesional sin disponibilidad semanal en
      // silencio, y el negocio solo lo notaría al no poder agendar con él.
      throw error instanceof Error ? error : new Error(errorMessage);
    }
  }

  /**
   * Dos fichas del mismo cliente pasaron a ser una: las citas de la absorbida
   * quedan colgando de la ficha buena, que es donde el negocio va a mirar el
   * historial.
   */
  @RabbitSubscribe(suscripcion("booking", EventNames.CORE_CLIENT_MERGED))
  async handleClientMerged(event: ClientMergedEvent): Promise<void> {
    const { businessId, supervivienteId, absorbidoId } = event.payload;

    // Reasignar es idempotente: una reentrega no encuentra ya nada que mover.
    const { affected } = await this.apptRepo.update(
      { businessId, clientId: absorbidoId },
      { clientId: supervivienteId }
    );

    this.logger.log(
      `Fusión de clientes ${absorbidoId} → ${supervivienteId}: ${affected ?? 0} las citas reasignadas`
    );
  }

  /** Olvida el huso cacheado del negocio cuando cambian sus datos. */
  @RabbitSubscribe(suscripcion("booking", EventNames.CORE_BUSINESS_UPDATED))
  async handleBusinessUpdated(event: BusinessUpdatedEvent): Promise<void> {
    const { businessId } = event.payload;
    await this.zonas.olvidar(businessId);
    this.logger.log(`Huso olvidado del negocio ${businessId}`);
  }

  /**
   * Olvida la apertura cacheada cuando el negocio cambia su horario o declara
   * un día especial.
   */
  @RabbitSubscribe(
    suscripcion("booking", EventNames.CORE_BUSINESS_HOURS_UPDATED)
  )
  async handleBusinessHoursUpdated(
    event: BusinessHoursUpdatedEvent
  ): Promise<void> {
    const { businessId } = event.payload;
    await this.horarios.olvidar(businessId);
    this.logger.log(`Apertura olvidada del negocio ${businessId}`);
  }

  /** Olvida la política de reserva cacheada cuando cambia la configuración. */
  @RabbitSubscribe(
    suscripcion("booking", EventNames.CORE_BUSINESS_CONFIG_UPDATED)
  )
  async handleBusinessConfigUpdated(
    event: BusinessConfigUpdatedEvent
  ): Promise<void> {
    const { businessId } = event.payload;
    await this.politicas.olvidar(businessId);
    this.logger.log(`Política de reserva olvidada del negocio ${businessId}`);
  }
}

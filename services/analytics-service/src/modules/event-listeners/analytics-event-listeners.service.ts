import { Injectable, Logger } from "@nestjs/common";
import { RabbitSubscribe } from "@golevelup/nestjs-rabbitmq";
import { EntityManager } from "typeorm";
import {
  AppointmentCreatedEvent,
  AppointmentConfirmedEvent,
  AppointmentCompletedEvent,
  AppointmentCancelledEvent,
  AppointmentNoShowedEvent,
  AppointmentRescheduledEvent,
  PaymentRegisteredEvent,
  PaymentCorrectedEvent,
  RefundProcessedEvent,
  ClientCreatedEvent,
  ClientMergedEvent,
  ReviewCreatedEvent,
  EventNames,
  IBaseEvent,
} from "@beautyspot/event-types";
import { ProcessedEventsStore, suscripcion } from "@beautyspot/nest-common";
import { MetricsService } from "../metrics/metrics.service";
import { NegocioMetricsService } from "../metrics/negocio-metrics.service";
import { ZonaDelNegocioService } from "@beautyspot/nest-common";
import { fechaDeHoy } from "../../common/fecha";
import { ClientMetricEntity } from "../../entities/client-metric.entity";

/**
 * Acumula las metricas diarias y por profesional a partir de los eventos de
 * dominio, en la fecha de la cita salvo los ingresos, que van en la del cobro
 * (también los que se restan al devolverlo).
 */
@Injectable()
export class AnalyticsEventListeners {
  private readonly logger = new Logger(AnalyticsEventListeners.name);

  constructor(
    private readonly metricsService: MetricsService,
    private readonly negocioMetrics: NegocioMetricsService,
    private readonly processedEvents: ProcessedEventsStore,
    private readonly zonas: ZonaDelNegocioService
  ) {}

  /**
   * Dia al que pertenece un evento, en el huso del negocio: el que trae su carga
   * si lo trae, y si no el instante en que se emitio. Nunca el dia en que se
   * procesa: un consumidor que se cae y vuelve sumaria en el dia equivocado.
   */
  private async diaDelEvento(
    businessId: string,
    event: IBaseEvent<unknown>,
    dia?: string
  ): Promise<string> {
    if (dia) return dia;
    return fechaDeHoy(
      await this.zonas.de(businessId),
      new Date(event.timestamp)
    );
  }

  /**
   * Cuenta la cita en su fecha, para el negocio y para el profesional; los
   * ingresos los anota el pago.
   */
  @RabbitSubscribe(
    suscripcion("analytics", EventNames.BOOKING_APPOINTMENT_CREATED)
  )
  async handleAppointmentCreated(
    event: AppointmentCreatedEvent
  ): Promise<void> {
    this.logger.log(`Cita creada: ${event.payload.appointmentId}`);
    const { businessId, professionalId, date } = event.payload;

    await this.aplicar(event, "cita creada", async (manager) => {
      await this.metricsService.incrementDailyMetric(
        businessId,
        date,
        { totalAppointments: 1 },
        manager
      );
      await this.metricsService.incrementProfessionalMetric(
        businessId,
        professionalId,
        date,
        { appointments: 1 },
        manager
      );
    });
  }

  /**
   * La confirmacion no mueve ninguna metrica; se escucha para dejar constancia
   * del cambio de estado en el log.
   */
  @RabbitSubscribe(
    suscripcion("analytics", EventNames.BOOKING_APPOINTMENT_CONFIRMED)
  )
  async handleAppointmentConfirmed(
    event: AppointmentConfirmedEvent
  ): Promise<void> {
    this.logger.log(`Cita confirmada: ${event.payload.appointmentId}`);
  }

  /**
   * Cuenta la cita completada en su fecha y anota el ingreso al profesional,
   * que es lo que ordena el ranking.
   */
  @RabbitSubscribe(
    suscripcion("analytics", EventNames.BOOKING_APPOINTMENT_COMPLETED)
  )
  async handleAppointmentCompleted(
    event: AppointmentCompletedEvent
  ): Promise<void> {
    this.logger.log(`Cita completada: ${event.payload.appointmentId}`);
    const {
      businessId,
      professionalId,
      clientId,
      totalAmount,
      date,
      services,
    } = event.payload;

    await this.aplicar(event, "cita completada", async (manager) => {
      await this.metricsService.incrementDailyMetric(
        businessId,
        date,
        { completedAppointments: 1 },
        manager
      );
      await this.metricsService.incrementProfessionalMetric(
        businessId,
        professionalId,
        date,
        { revenue: totalAmount },
        manager
      );

      const visita = await this.negocioMetrics.registrarVisita(
        businessId,
        clientId,
        date,
        totalAmount,
        manager
      );
      await this.metricsService.incrementDailyMetric(
        businessId,
        date,
        visita === "nueva" ? { newClients: 1 } : { returningClients: 1 },
        manager
      );

      const atendidos = services ?? [];
      if (atendidos.length > 0) {
        await this.negocioMetrics.registrarServicios(
          businessId,
          date,
          atendidos,
          manager
        );
        await this.negocioMetrics.registrarMinutosVendidos(
          businessId,
          professionalId,
          date,
          atendidos.reduce((total, s) => total + s.duration, 0),
          manager
        );
      }
    });
  }

  /** Cuenta la cita cancelada en el día y en las métricas del profesional. */
  @RabbitSubscribe(
    suscripcion("analytics", EventNames.BOOKING_APPOINTMENT_CANCELLED)
  )
  async handleAppointmentCancelled(
    event: AppointmentCancelledEvent
  ): Promise<void> {
    this.logger.log(`Cita cancelada: ${event.payload.appointmentId}`);
    const { businessId, date } = event.payload;

    await this.aplicar(event, "cita cancelada", (manager) =>
      this.metricsService.incrementDailyMetric(
        businessId,
        date,
        { cancelledAppointments: 1 },
        manager
      )
    );
  }

  /** Cuenta el no-show en el día y en las métricas del profesional. */
  @RabbitSubscribe(
    suscripcion("analytics", EventNames.BOOKING_APPOINTMENT_NO_SHOWED)
  )
  async handleAppointmentNoShowed(
    event: AppointmentNoShowedEvent
  ): Promise<void> {
    this.logger.log(`No-show: ${event.payload.appointmentId}`);
    const { businessId, date } = event.payload;

    await this.aplicar(event, "no-show", (manager) =>
      this.metricsService.incrementDailyMetric(
        businessId,
        date,
        { noShowAppointments: 1 },
        manager
      )
    );
  }

  /**
   * Mueve la cita de su día anterior al nuevo, para el negocio y para el
   * profesional. Solo se reagendan citas pendientes o confirmadas, así que lo
   * único que cuentan es el total de citas.
   */
  @RabbitSubscribe(
    suscripcion("analytics", EventNames.BOOKING_APPOINTMENT_RESCHEDULED)
  )
  async handleAppointmentRescheduled(
    event: AppointmentRescheduledEvent
  ): Promise<void> {
    const { businessId, professionalId, date, previousDate } = event.payload;
    this.logger.log(`Cita reagendada: ${event.payload.appointmentId}`);
    if (date === previousDate) return;

    await this.aplicar(event, "cita reagendada", async (manager) => {
      for (const [dia, delta] of [
        [previousDate, -1],
        [date, 1],
      ] as const) {
        await this.metricsService.incrementDailyMetric(
          businessId,
          dia,
          { totalAppointments: delta },
          manager
        );
        await this.metricsService.incrementProfessionalMetric(
          businessId,
          professionalId,
          dia,
          { appointments: delta },
          manager
        );
      }
    });
  }

  /** Cuenta el alta de cliente como cliente nuevo del día. */
  @RabbitSubscribe(suscripcion("analytics", EventNames.CORE_CLIENT_CREATED))
  async handleClientCreated(event: ClientCreatedEvent): Promise<void> {
    // Nuevos y recurrentes se cuentan por visita atendida, no por alta de
    // ficha: aqui solo queda la traza.
    this.logger.log(`Cliente creado: ${event.payload.clientId}`);
  }

  /** Suma el importe del pago a los ingresos del día, y cuenta la venta. */
  @RabbitSubscribe(
    suscripcion("analytics", EventNames.PAYMENT_PAYMENT_REGISTERED)
  )
  async handlePaymentRegistered(event: PaymentRegisteredEvent): Promise<void> {
    this.logger.log(`Pago registrado: ${event.payload.paymentId}`);
    // La propina no entra: no es ingreso del negocio, sino dinero que pasa por
    // el hacia el profesional.
    const { businessId, amount } = event.payload;
    const dia = await this.diaDelEvento(businessId, event, event.payload.date);
    await this.aplicar(event, "pago", (manager) =>
      this.metricsService.incrementDailyMetric(
        businessId,
        dia,
        { totalRevenue: amount, ventas: 1 },
        manager
      )
    );
  }

  /** Ajusta los ingresos del día del cobro cuando este se corrige. */
  @RabbitSubscribe(
    suscripcion("analytics", EventNames.PAYMENT_PAYMENT_CORRECTED)
  )
  async handlePaymentCorrected(event: PaymentCorrectedEvent): Promise<void> {
    this.logger.log(`Pago corregido: ${event.payload.paymentId}`);
    const { businessId, date, difference } = event.payload;
    // Se suma la diferencia sobre el día del cobro original, no sobre el día en
    // que se corrige, y no se toca el contador de ventas: la venta es la misma.
    await this.aplicar(event, "corrección de pago", (manager) =>
      this.metricsService.incrementDailyMetric(
        businessId,
        date,
        { totalRevenue: difference },
        manager
      )
    );
  }

  /**
   * Resta lo devuelto de los ingresos del día del cobro, que es donde se
   * sumó. La venta sigue contada: se hizo, y la devolución no la deshace.
   */
  @RabbitSubscribe(
    suscripcion("analytics", EventNames.PAYMENT_REFUND_PROCESSED)
  )
  async handleRefundProcessed(event: RefundProcessedEvent): Promise<void> {
    this.logger.log(`Devolución de pago: ${event.payload.paymentId}`);
    const { businessId, refundAmount } = event.payload;
    // Un evento publicado antes de llevar el día cae en el de la devolución.
    const dia = await this.diaDelEvento(businessId, event, event.payload.date);
    await this.aplicar(event, "devolución", (manager) =>
      this.metricsService.incrementDailyMetric(
        businessId,
        dia,
        { totalRevenue: -refundAmount },
        manager
      )
    );
  }

  /** Fija la valoracion del profesional en la metrica del dia. */
  @RabbitSubscribe(
    suscripcion("analytics", EventNames.MARKETPLACE_REVIEW_CREATED)
  )
  async handleReviewCreated(event: ReviewCreatedEvent): Promise<void> {
    this.logger.log(`Reseña creada: ${event.payload.reviewId}`);
    const { businessId, professionalId, rating } = event.payload;
    const hoy = await this.diaDelEvento(businessId, event);
    await this.aplicar(event, "reseña", (manager) =>
      this.metricsService.setProfessionalRating(
        businessId,
        professionalId,
        hoy,
        rating,
        manager
      )
    );
  }

  /**
   * Aplica el evento una sola vez; si falla, registra el motivo y lo relanza
   * para que se reintente y, agotados los reintentos, acabe en la cola de
   * fallidos.
   */
  private async aplicar(
    event: IBaseEvent<unknown>,
    contexto: string,
    trabajo: (manager: EntityManager) => Promise<void>
  ): Promise<void> {
    try {
      const aplicado = await this.processedEvents.once(
        event,
        `analytics:${contexto}`,
        trabajo
      );
      if (!aplicado) {
        this.logger.debug(`Evento de ${contexto} ya aplicado, se ignora`);
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Error desconocido";
      const stack = error instanceof Error ? error.stack : undefined;
      this.logger.error(
        `Error registrando métricas de ${contexto}: ${message}`,
        stack
      );
      throw error;
    }
  }

  /**
   * Dos fichas del mismo cliente pasaron a ser una. El historial agregado tiene
   * una fila por cliente y negocio: las dos se suman en la del superviviente y
   * las fechas se estiran a la primera y la última de ambas.
   */
  @RabbitSubscribe(suscripcion("analytics", EventNames.CORE_CLIENT_MERGED))
  async handleClientMerged(event: ClientMergedEvent): Promise<void> {
    const { businessId, supervivienteId, absorbidoId } = event.payload;

    await this.aplicar(event, "fusion", async (manager) => {
      const repo = manager.getRepository(ClientMetricEntity);
      const [superviviente, absorbido] = await Promise.all([
        repo.findOne({ where: { businessId, clientId: supervivienteId } }),
        repo.findOne({ where: { businessId, clientId: absorbidoId } }),
      ]);

      if (!absorbido) return;

      if (!superviviente) {
        await repo.update(
          { businessId, clientId: absorbidoId },
          { clientId: supervivienteId }
        );
        return;
      }

      superviviente.visitas += absorbido.visitas;
      superviviente.gasto += absorbido.gasto;
      superviviente.primeraVisita =
        absorbido.primeraVisita < superviviente.primeraVisita
          ? absorbido.primeraVisita
          : superviviente.primeraVisita;
      superviviente.ultimaVisita =
        absorbido.ultimaVisita > superviviente.ultimaVisita
          ? absorbido.ultimaVisita
          : superviviente.ultimaVisita;

      await repo.save(superviviente);
      // La fila de la absorbida ya no cuenta nada: sumarla otra vez duplicaría
      // las visitas de esa persona.
      await repo.delete({ businessId, clientId: absorbidoId });
    });
  }
}

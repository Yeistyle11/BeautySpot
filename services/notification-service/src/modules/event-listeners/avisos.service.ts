import { randomUUID } from "crypto";
import { Injectable, Logger } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import { AmqpConnection } from "@golevelup/nestjs-rabbitmq";
import { InternalHttpClient } from "@beautyspot/nest-common";
import {
  NotificationChannel,
  NotificationType,
  Role,
} from "@beautyspot/shared-types";
import { EVENTS_EXCHANGE, EventNames } from "@beautyspot/event-types";
import { NotificationsService } from "../notifications/notifications.service";
import { NotificationPreferencesService } from "../notification-preferences/notification-preferences.service";
import { CorreoSinDestinatario } from "../emails/email.service";

/** Quién, dentro del negocio, recibe los avisos de la agenda. */
const ROLES_DE_GESTION: string[] = [Role.OWNER, Role.ADMIN, Role.RECEPTIONIST];

/**
 * Como se avisa: consulta la preferencia, escribe la notificacion, encola el
 * correo y publica la traza. A quien avisar lo deciden los listeners.
 */
@Injectable()
export class AvisosService {
  private readonly logger = new Logger(AvisosService.name);

  constructor(
    private readonly amqpConnection: AmqpConnection,
    private readonly notifications: NotificationsService,
    private readonly http: InternalHttpClient,
    private readonly preferencias: NotificationPreferencesService
  ) {}

  /**
   * Publica en RabbitMQ el evento de correo encolado, para trazabilidad. Su
   * fallo solo se registra: el correo ya está en la cola y reintentar el
   * evento lo mandaría dos veces.
   */
  async emitEmailQueuedEvent(
    jobId: string,
    to: string,
    template: string,
    subject: string
  ): Promise<void> {
    try {
      await this.amqpConnection.publish(
        EVENTS_EXCHANGE,
        EventNames.NOTIFICATION_EMAIL_QUEUED,
        {
          // El sobre va a mano: este servicio solo trae el RabbitMQ de los
          // consumidores.
          eventId: randomUUID(),
          eventType: EventNames.NOTIFICATION_EMAIL_QUEUED,
          timestamp: new Date(),
          correlationId: jobId,
          payload: { jobId, to, template, subject },
        }
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Error desconocido";
      this.logger.warn(
        `No se publicó la traza del correo ${jobId}: ${message}`
      );
    }
  }

  /**
   * Deja al cliente una notificación dentro de la aplicación, junto al correo;
   * solo la reciben los clientes con cuenta, no quien reserva como invitado.
   * Con `manager` se escribe en la transacción que marca el evento como
   * procesado: si el evento falla y se reintenta, no queda duplicada.
   */
  async avisarEnLaApp(
    userId: string | null,
    businessId: string,
    type: NotificationType,
    title: string,
    message: string,
    data?: Record<string, unknown>,
    manager?: EntityManager
  ): Promise<void> {
    if (!userId) return;
    if (
      !(await this.aceptaRecibir(
        userId,
        businessId,
        type,
        NotificationChannel.IN_APP
      ))
    ) {
      return;
    }

    await this.notifications.create(
      {
        businessId,
        userId,
        type,
        title,
        message,
        data,
      },
      manager
    );
  }

  /**
   * Indica si el usuario acepta ese tipo por ese canal; si la preferencia no
   * se puede leer, el aviso sale igual.
   */
  async aceptaRecibir(
    userId: string,
    businessId: string,
    type: NotificationType,
    channel: NotificationChannel
  ): Promise<boolean> {
    try {
      return await this.preferencias.isNotificationEnabled(
        userId,
        businessId,
        type,
        channel
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Error desconocido";
      this.logger.warn(
        `No se pudo leer la preferencia de ${userId}: se envia igualmente (${message})`
      );
      return true;
    }
  }

  /**
   * Deja el aviso a quien atiende el negocio: dueno, administracion y
   * recepcion. El profesional recibe los suyos por su propia membresia.
   */
  async avisarAlNegocio(
    businessId: string,
    type: NotificationType,
    title: string,
    message: string,
    data?: Record<string, unknown>,
    manager?: EntityManager
  ): Promise<void> {
    const miembros = await this.equipoDelNegocio(businessId);

    // El aviso de cada uno son dos consultas -su preferencia y el alta-, y
    // ninguno depende del anterior. En serie, un equipo de quince alargaba el
    // consumo del evento por treinta idas y vueltas seguidas.
    await Promise.all(
      miembros.map((userId) =>
        this.avisarEnLaApp(
          userId,
          businessId,
          type,
          title,
          message,
          data,
          manager
        )
      )
    );
  }

  /**
   * Encola el correo si el destinatario lo acepta. Si no se puede encolar,
   * lanza para que el evento se reintente; solo se omite, con constancia en
   * el log, cuando el cliente no tiene correo al que escribir.
   */
  async intentarCorreo(
    contexto: string,
    envio: () => Promise<void>,
    destinatario?: {
      userId: string | null;
      businessId: string;
      type: NotificationType;
    }
  ): Promise<void> {
    // Quien reserva como invitado no tiene cuenta y por tanto no tiene
    // preferencias: recibe el correo, que es su único canal.
    if (
      destinatario?.userId &&
      !(await this.aceptaRecibir(
        destinatario.userId,
        destinatario.businessId,
        destinatario.type,
        NotificationChannel.EMAIL
      ))
    ) {
      return;
    }

    try {
      await envio();
    } catch (error) {
      if (!(error instanceof CorreoSinDestinatario)) throw error;
      this.logger.warn(`El correo de ${contexto} no sale: ${error.message}`);
    }
  }

  /**
   * Registra el fallo del envío y lo vuelve a lanzar, para que el mensaje se
   * reintente en lugar de darse por consumido.
   */
  logError(context: string, error: unknown): never {
    const message =
      error instanceof Error ? error.message : "Error desconocido";
    const stack = error instanceof Error ? error.stack : undefined;
    this.logger.error(`Error enviando email de ${context}: ${message}`, stack);
    throw error instanceof Error ? error : new Error(message);
  }

  /** Identificadores del equipo que gestiona la agenda del negocio. */
  private async equipoDelNegocio(businessId: string): Promise<string[]> {
    // Sin el equipo no hay a quién avisar: si auth no responde, el evento
    // falla y se reintenta.
    const miembros = await this.http.pedir<{ userId: string; role: string }[]>(
      "auth",
      `/internal/memberships/business/${businessId}`
    );

    return (miembros ?? [])
      .filter((m) => ROLES_DE_GESTION.includes(m.role))
      .map((m) => m.userId);
  }
}

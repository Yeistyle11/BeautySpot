import { Injectable, Logger } from "@nestjs/common";
import { RabbitSubscribe } from "@golevelup/nestjs-rabbitmq";
import { ConfigService } from "@nestjs/config";
import { ProcessedEventsStore, suscripcion } from "@beautyspot/nest-common";
import { ocultarCorreo } from "@beautyspot/shared-utils";
import {
  BusinessCreatedEvent,
  UserRegisteredEvent,
  PasswordResetRequestedEvent,
  EmailVerificationRequestedEvent,
  RegistroDuplicadoEvent,
  CuentaBloqueadaEvent,
  AltaDeStaffEvent,
  EventNames,
} from "@beautyspot/event-types";
import { EmailService } from "../emails/email.service";
import { DataEnricherService } from "../data-enricher/data-enricher.service";
import { AvisosService } from "./avisos.service";

/**
 * Correos de la cuenta: bienvenidas, restablecer contrasena, confirmar el correo,
 * alta repetida y bloqueo por intentos fallidos.
 */
@Injectable()
export class CuentaListeners {
  private readonly logger = new Logger(CuentaListeners.name);

  constructor(
    private readonly emailService: EmailService,
    private readonly configService: ConfigService,
    private readonly processedEvents: ProcessedEventsStore,
    private readonly avisos: AvisosService,
    private readonly dataEnricher: DataEnricherService
  ) {}

  /** Al registrarse alguien que viene a reservar, encola su bienvenida. */
  @RabbitSubscribe(suscripcion("notification", EventNames.AUTH_USER_REGISTERED))
  async handleUserRegistered(event: UserRegisteredEvent) {
    this.logger.log(
      `Usuario registrado: ${ocultarCorreo(event.payload.email)}`
    );
    try {
      await this.processedEvents.once(
        event,
        "notification:bienvenida",
        async () => {
          const { email, name } = event.payload;
          const { jobId, subject } = await this.emailService.queueWelcomeEmail(
            email,
            { clientName: name }
          );
          await this.avisos.emitEmailQueuedEvent(
            jobId,
            email,
            "welcome-email",
            subject
          );
        }
      );
    } catch (error) {
      this.avisos.logError("bienvenida", error);
    }
  }

  /**
   * Da la bienvenida a quien un negocio dio de alta en su equipo, con el enlace
   * para elegir su contraseña: hasta que lo use, la cuenta no tiene ninguna.
   */
  @RabbitSubscribe(suscripcion("notification", EventNames.AUTH_STAFF_ALTA))
  async handleAltaDeStaff(event: AltaDeStaffEvent) {
    const { email, name, businessId, token, expiresAt } = event.payload;
    this.logger.log(`Alta en un equipo: ${ocultarCorreo(email)}`);

    try {
      await this.processedEvents.once(
        event,
        "notification:bienvenida de equipo",
        async () => {
          const negocio =
            await this.dataEnricher.enrichBusinessData(businessId);
          const { jobId, subject } =
            await this.emailService.queueBienvenidaEquipo(email, {
              clientName: name,
              businessName: negocio.businessName,
              enlaceContrasena: `${this.appUrl()}/reset-password?token=${encodeURIComponent(token)}`,
              expiryHours: Math.max(
                1,
                Math.round(
                  (new Date(expiresAt).getTime() - Date.now()) / 3600000
                )
              ),
            });
          await this.avisos.emitEmailQueuedEvent(
            jobId,
            email,
            "bienvenida-equipo",
            subject
          );
        }
      );
    } catch (error) {
      this.avisos.logError("bienvenida de equipo", error);
    }
  }

  /**
   * Al dar de alta un negocio, da la bienvenida a su dueño con los pasos para
   * dejarlo listo. El evento solo trae su id: el correo se pide a auth.
   */
  @RabbitSubscribe(
    suscripcion("notification", EventNames.CORE_BUSINESS_CREATED)
  )
  async handleBusinessCreated(event: BusinessCreatedEvent) {
    const { businessId, name, ownerId } = event.payload;
    this.logger.log(`Negocio dado de alta: ${businessId}`);

    try {
      await this.processedEvents.once(
        event,
        "notification:bienvenida del negocio",
        async () => {
          const dueno = await this.dataEnricher.enrichUserContact(ownerId);
          // Sin a quién escribir no hay correo; el negocio ya está creado.
          if (!dueno?.email) return;

          const { jobId, subject } =
            await this.emailService.queueBienvenidaNegocio(dueno.email, {
              clientName: dueno.name,
              businessName: name,
            });
          await this.avisos.emitEmailQueuedEvent(
            jobId,
            dueno.email,
            "bienvenida-negocio",
            subject
          );
        }
      );
    } catch (error) {
      this.avisos.logError("bienvenida del negocio", error);
    }
  }

  /**
   * Avisa al dueño de una cuenta de que alguien intentó registrarse con su
   * correo. El alta responde lo mismo exista o no, así que este correo es lo
   * único que distingue los dos casos, y lo recibe el dueño del buzón.
   */
  @RabbitSubscribe(
    suscripcion("notification", EventNames.AUTH_REGISTRO_DUPLICADO)
  )
  async handleRegistroDuplicado(event: RegistroDuplicadoEvent) {
    const { email, name } = event.payload;

    this.logger.log(
      `Alta repetida sobre una cuenta existente: ${ocultarCorreo(email)}`
    );

    try {
      await this.processedEvents.once(
        event,
        "notification:alta repetida",
        async () => {
          const { jobId, subject } =
            await this.emailService.queueRegistroDuplicado(email, {
              clientName: name,
              recoveryLink: `${this.appUrl()}/forgot-password`,
            });

          await this.avisos.emitEmailQueuedEvent(
            jobId,
            email,
            "registro-duplicado",
            subject
          );
        }
      );
    } catch (error) {
      this.avisos.logError("alta repetida", error);
    }
  }

  /**
   * Avisa al titular de que se bloqueó el acceso a su cuenta por intentos
   * fallidos. Es quien puede reconocer si fueron suyos, y el correo le da la
   * salida: cambiar la contraseña levanta el bloqueo.
   */
  @RabbitSubscribe(
    suscripcion("notification", EventNames.AUTH_CUENTA_BLOQUEADA)
  )
  async handleCuentaBloqueada(event: CuentaBloqueadaEvent) {
    const { email, name, hasta, motivo } = event.payload;

    this.logger.log(
      `Acceso bloqueado (${motivo}) a la cuenta ${ocultarCorreo(email)}`
    );

    try {
      await this.processedEvents.once(
        event,
        "notification:cuenta bloqueada",
        async () => {
          const minutos = Math.max(
            1,
            Math.ceil((new Date(hasta).getTime() - Date.now()) / 60000)
          );
          const { jobId, subject } =
            await this.emailService.queueCuentaBloqueada(email, {
              clientName: name,
              minutos,
              desdeTodas: motivo === "cuenta",
            });

          await this.avisos.emitEmailQueuedEvent(
            jobId,
            email,
            "cuenta-bloqueada",
            subject
          );
        }
      );
    } catch (error) {
      this.avisos.logError("cuenta bloqueada", error);
    }
  }

  /** Ante una solicitud de reset, arma el enlace con vencimiento y encola el correo. */
  @RabbitSubscribe(
    suscripcion("notification", EventNames.AUTH_PASSWORD_RESET_REQUESTED)
  )
  async handlePasswordResetRequested(event: PasswordResetRequestedEvent) {
    const { email, name, resetToken, expiresAt } = event.payload;

    this.logger.log(
      `Solicitud de reset de contraseña para: ${ocultarCorreo(email)}`
    );

    try {
      await this.processedEvents.once(
        event,
        "notification:reset de contraseña",
        async () => {
          const resetLink = `${this.appUrl()}/reset-password?token=${resetToken}`;

          const { jobId, subject } = await this.emailService.queuePasswordReset(
            email,
            {
              clientName: name,
              resetLink,
              expiryHours: this.horasHasta(expiresAt),
            }
          );

          await this.avisos.emitEmailQueuedEvent(
            jobId,
            email,
            "password-reset",
            subject
          );
        }
      );
    } catch (error) {
      this.avisos.logError("reset de contraseña", error);
    }
  }

  /** Ante un alta o un reenvío, arma el enlace de confirmación y encola el correo. */
  @RabbitSubscribe(
    suscripcion("notification", EventNames.AUTH_EMAIL_VERIFICATION_REQUESTED)
  )
  async handleEmailVerificationRequested(
    event: EmailVerificationRequestedEvent
  ) {
    const { email, name, verificationToken, expiresAt } = event.payload;

    this.logger.log(
      `Solicitud de confirmación de correo para: ${ocultarCorreo(email)}`
    );

    try {
      await this.processedEvents.once(
        event,
        "notification:confirmación de correo",
        async () => {
          const verificationLink = `${this.appUrl()}/verify-email?token=${verificationToken}`;

          const { jobId, subject } =
            await this.emailService.queueEmailVerification(email, {
              clientName: name,
              verificationLink,
              expiryHours: this.horasHasta(expiresAt),
            });

          await this.avisos.emitEmailQueuedEvent(
            jobId,
            email,
            "email-verification",
            subject
          );
        }
      );
    } catch (error) {
      this.avisos.logError("confirmación de correo", error);
    }
  }

  /**
   * Origen publico de la aplicacion, del que cuelgan los enlaces del correo:
   * el del navegador, que es quien sirve `/verify-email` y `/reset-password`.
   */
  private appUrl(): string {
    return this.configService.get<string>("APP_URL", "http://localhost:8080");
  }

  /** Horas que le quedan al enlace, redondeadas hacia arriba para el correo. */
  private horasHasta(expiresAt: string | Date): number {
    return Math.ceil(
      (new Date(expiresAt).getTime() - Date.now()) / (1000 * 60 * 60)
    );
  }
}

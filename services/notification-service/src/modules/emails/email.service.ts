import { Injectable, Logger, Optional } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import { InternalHttpClient } from "@beautyspot/nest-common";
import { aTextoPlano, PlantillasService } from "./plantillas.service";
import { SmtpTransport } from "./smtp.transport";
import { diaCompleto, primerNombre } from "./ayudantes-de-plantilla";
import { horaEnCastellano } from "./fechas-en-castellano";
import { enlacesDeCita, type CitaEnlazable } from "./enlaces-de-correo";

type EmailPriority = "low" | "normal" | "high";

/**
 * El PDF de una factura emitida, que se pide a payment al enviar y no al
 * encolar: el trabajo guarda solo la referencia, no el fichero.
 */
export interface AdjuntoDeFactura {
  invoiceId: string;
  businessId: string;
  /** Nombre del fichero adjunto. */
  nombre: string;
}

/** Cuánto se espera al PDF: generarlo pide datos a core y lleva su tiempo. */
const ESPERA_DEL_PDF_MS = 15000;

/** Parámetros para encolar un correo: destinatario, plantilla, datos, asunto y prioridad. */
interface QueueEmailInput {
  to: string;
  template: string;
  data: Record<string, unknown>;
  subject: string;
  priority?: EmailPriority;
  /** Nombre con el que firma: el del negocio en los correos de sus citas. */
  remitente?: string;
  adjunto?: AdjuntoDeFactura;
}

/** Lo que devuelve encolar: el trabajo y el asunto con que saldrá. */
/**
 * El correo no tiene a quién ir: un cliente sin correo en su ficha. No se
 * arregla reintentando.
 */
export class CorreoSinDestinatario extends Error {
  constructor(plantilla: string) {
    super(`sin destinatario para ${plantilla}`);
    this.name = "CorreoSinDestinatario";
  }
}

export interface CorreoEncolado {
  jobId: string;
  subject: string;
}

/** Los datos de una cita que llevan sus correos. */
export interface DatosDeCita extends CitaEnlazable {
  clientName: string;
  professionalName: string;
  serviceName: string;
  /** Minutos que dura lo reservado. */
  duration?: number;
  appointmentDate: string;
  appointmentTime: string;
  businessName: string;
  businessAddress?: string;
  businessPhone?: string;
}

/** Datos de una factura emitida o del recibo de un cobro. */
export interface DatosDeFactura {
  clientName: string;
  invoiceNumber: string;
  /** Día de la factura o del cobro, `YYYY-MM-DD`. */
  invoiceDate?: string;
  businessName: string;
  businessAddress?: string;
  businessPhone?: string;
  services: { name: string; price: number }[];
  /** Total cobrado. */
  amount: number;
  subtotal?: number;
  tax?: number;
  /** Recibo de un cobro, no factura emitida. */
  esRecibo?: boolean;
  /** Si el cliente tiene cuenta y puede ver sus facturas en el panel. */
  conCuenta?: boolean;
  /** Factura emitida y su negocio: con ellos se le adjunta el PDF. */
  invoiceId?: string;
  businessId?: string;
}

/**
 * Compone los correos transaccionales del producto: qué plantilla lleva cada
 * aviso, con qué asunto sale, quién lo firma y a dónde llevan sus botones.
 * Renderizar y entregar son de {@link PlantillasService} y {@link SmtpTransport}.
 */
@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);

  constructor(
    private readonly plantillas: PlantillasService,
    private readonly smtp: SmtpTransport,
    @InjectQueue("emails") private readonly emailQueue: Queue,
    @Optional() private readonly config?: ConfigService,
    @Optional() private readonly http?: InternalHttpClient
  ) {}

  /** Dirección de la aplicación, sin barra final. */
  private appUrl(): string {
    return (
      this.config?.get<string>("APP_URL") ?? "http://localhost:8080"
    ).replace(/\/$/, "");
  }

  /**
   * Renderiza la plantilla y envía el correo por SMTP. Con `adjunto`, adjunta el
   * PDF de la factura; si no llega, falla salvo con `sinAdjuntoSiFalla`.
   */
  async sendEmail(
    to: string,
    templateName: string,
    context: Record<string, unknown> = {},
    adjunto?: AdjuntoDeFactura,
    sinAdjuntoSiFalla = false
  ): Promise<{ messageId: string }> {
    const html = this.plantillas.render(templateName, context);
    const attachments = adjunto
      ? await this.pdfDe(adjunto, sinAdjuntoSiFalla)
      : undefined;
    return this.smtp.enviar({
      to,
      subject:
        (context.subject as string | undefined) ||
        `BeautySpot - ${templateName}`,
      html,
      text: aTextoPlano(html),
      remitente: context.remitente as string | undefined,
      ...(attachments?.length ? { attachments } : {}),
    });
  }

  /** El PDF de la factura listo para adjuntar; vacío si falla y se tolera. */
  private async pdfDe(
    adjunto: AdjuntoDeFactura,
    sinAdjuntoSiFalla: boolean
  ): Promise<{ filename: string; content: Buffer; contentType: string }[]> {
    try {
      if (!this.http) throw new Error("Sin cliente interno para pedir el PDF");
      const pdf = await this.http.pedirBinario(
        "payment",
        `/internal/invoices/${adjunto.invoiceId}/pdf?businessId=${adjunto.businessId}`,
        { timeoutMs: ESPERA_DEL_PDF_MS }
      );
      return [
        {
          filename: adjunto.nombre,
          content: pdf,
          contentType: "application/pdf",
        },
      ];
    } catch (error) {
      if (!sinAdjuntoSiFalla) throw error;
      this.logger.warn(
        `La factura ${adjunto.invoiceId} sale sin PDF: ${error instanceof Error ? error.message : String(error)}`
      );
      return [];
    }
  }

  /** Encola el correo en BullMQ para que el worker lo envíe de forma asíncrona. */
  private async queueEmail(input: QueueEmailInput): Promise<CorreoEncolado> {
    if (!input.to?.trim()) throw new CorreoSinDestinatario(input.template);
    const context = {
      ...input.data,
      subject: input.subject,
      ...(input.remitente ? { remitente: input.remitente } : {}),
    };
    const job = await this.emailQueue.add("send", {
      to: input.to,
      template: input.template,
      subject: input.subject,
      context,
      priority: input.priority ?? "normal",
      ...(input.adjunto ? { adjunto: input.adjunto } : {}),
    });
    return { jobId: job.id!, subject: input.subject };
  }

  /** Los datos de una cita con los enlaces que le corresponden. */
  private conEnlaces(cita: DatosDeCita): Record<string, unknown> {
    return { ...cita, ...enlacesDeCita(this.appUrl(), cita) };
  }

  /** «domingo 25 de octubre», para el asunto. */
  private dia(fecha: string): string {
    return diaCompleto(fecha).toLowerCase();
  }

  /** Acuse de la cita recién pedida, que nace pendiente de confirmar. */
  async queueAppointmentCreated(
    to: string,
    cita: DatosDeCita
  ): Promise<CorreoEncolado> {
    return this.queueEmail({
      to,
      template: "appointment-created",
      data: this.conEnlaces(cita),
      subject: `Recibimos tu solicitud para el ${this.dia(cita.appointmentDate)}`,
      priority: "high",
      remitente: cita.businessName,
    });
  }

  /** Confirmación de la cita (prioridad alta). */
  async queueAppointmentConfirmation(
    to: string,
    cita: DatosDeCita
  ): Promise<CorreoEncolado> {
    return this.queueEmail({
      to,
      template: "appointment-confirmed",
      data: this.conEnlaces(cita),
      subject: `Tu cita del ${this.dia(cita.appointmentDate)} está confirmada`,
      priority: "high",
      remitente: cita.businessName,
    });
  }

  /** Recordatorio de la víspera. */
  async queueAppointmentReminder24h(
    to: string,
    cita: DatosDeCita
  ): Promise<CorreoEncolado> {
    return this.queueEmail({
      to,
      template: "appointment-reminder-24h",
      data: this.conEnlaces(cita),
      subject: `Mañana a las ${horaEnCastellano(cita.appointmentTime)} te esperamos`,
      priority: "normal",
      remitente: cita.businessName,
    });
  }

  /** Recordatorio una hora antes de la cita (prioridad alta). */
  async queueAppointmentReminder1h(
    to: string,
    cita: DatosDeCita
  ): Promise<CorreoEncolado> {
    return this.queueEmail({
      to,
      template: "appointment-reminder-1h",
      data: this.conEnlaces(cita),
      subject: "Tu cita es en una hora",
      priority: "high",
      remitente: cita.businessName,
    });
  }

  /** Aviso de cita cancelada, con el motivo que se le puede decir al cliente. */
  async queueAppointmentCancelled(
    to: string,
    cita: DatosDeCita & {
      /** Motivo tipificado y redactado para el cliente, nunca la nota interna. */
      reason?: string;
    }
  ): Promise<CorreoEncolado> {
    return this.queueEmail({
      to,
      template: "appointment-cancelled",
      data: this.conEnlaces(cita),
      subject: `Tu cita del ${this.dia(cita.appointmentDate)} se canceló`,
      priority: "normal",
      remitente: cita.businessName,
    });
  }

  /** Factura emitida o recibo de un cobro sin comprobante propio. */
  async queueInvoice(
    to: string,
    factura: DatosDeFactura
  ): Promise<CorreoEncolado> {
    const items = factura.services.map((s) => ({
      name: s.name,
      amount: s.price,
    }));
    return this.queueEmail({
      to,
      template: "invoice-generated",
      data: {
        ...factura,
        items,
        total: factura.amount,
        ...(factura.conCuenta
          ? { enlaceFacturas: `${this.appUrl()}/dashboard/client/invoices` }
          : {}),
      },
      subject: factura.esRecibo
        ? `Tu recibo de ${factura.businessName}`
        : `Tu factura ${factura.invoiceNumber} de ${factura.businessName}`,
      priority: "normal",
      remitente: factura.businessName,
      // Solo la factura emitida tiene PDF; el recibo de un cobro no.
      ...(!factura.esRecibo && factura.invoiceId && factura.businessId
        ? {
            adjunto: {
              invoiceId: factura.invoiceId,
              businessId: factura.businessId,
              nombre: `Factura-${factura.invoiceNumber}.pdf`,
            },
          }
        : {}),
    });
  }

  /** Enlace para restablecer la contraseña (prioridad alta). */
  async queuePasswordReset(
    to: string,
    data: { clientName: string; resetLink: string; expiryHours: number }
  ): Promise<CorreoEncolado> {
    return this.queueEmail({
      to,
      template: "password-reset",
      data,
      subject: "Restablece tu contraseña de BeautySpot",
      priority: "high",
    });
  }

  /** Confirmación del correo al crear la cuenta (prioridad alta). */
  async queueEmailVerification(
    to: string,
    data: { clientName: string; verificationLink: string; expiryHours: number }
  ): Promise<CorreoEncolado> {
    return this.queueEmail({
      to,
      template: "email-verification",
      data,
      subject: "Confirma tu correo para entrar en BeautySpot",
      priority: "high",
    });
  }

  /** Petición de reseña tras la cita (prioridad baja). */
  async queueReviewRequest(
    to: string,
    data: {
      clientName: string;
      businessName: string;
      businessAddress?: string;
      businessPhone?: string;
      professionalName: string;
      reviewLink: string;
    }
  ): Promise<CorreoEncolado> {
    return this.queueEmail({
      to,
      template: "review-request",
      data,
      subject: `¿Qué tal tu visita, ${primerNombre(data.clientName)}?`,
      priority: "low",
      remitente: data.businessName,
    });
  }

  /** Felicitación de cumpleaños de parte del negocio (prioridad baja). */
  async queueBirthdayGreeting(
    to: string,
    data: {
      clientName: string;
      businessName: string;
      businessAddress?: string;
      businessPhone?: string;
    }
  ): Promise<CorreoEncolado> {
    return this.queueEmail({
      to,
      template: "birthday-greeting",
      data: {
        ...data,
        enlaceReservar: enlacesDeCita(this.appUrl(), data).enlaceReservar,
      },
      subject: `Feliz cumpleaños, ${primerNombre(data.clientName)}`,
      priority: "low",
      remitente: data.businessName,
    });
  }

  /** Bienvenida de quien se registra para reservar (prioridad baja). */
  async queueWelcomeEmail(
    to: string,
    data: { clientName: string }
  ): Promise<CorreoEncolado> {
    return this.queueEmail({
      to,
      template: "welcome-email",
      data: { ...data, enlaceExplorar: `${this.appUrl()}/marketplace` },
      subject: "Te damos la bienvenida a BeautySpot",
      priority: "low",
    });
  }

  /** Bienvenida del dueño al dar de alta su negocio (prioridad baja). */
  async queueBienvenidaNegocio(
    to: string,
    data: { clientName: string; businessName: string }
  ): Promise<CorreoEncolado> {
    return this.queueEmail({
      to,
      template: "bienvenida-negocio",
      data: { ...data, enlacePanel: `${this.appUrl()}/dashboard` },
      subject: `${data.businessName} ya está en BeautySpot`,
      priority: "low",
    });
  }

  /**
   * Bienvenida de quien un negocio da de alta en su equipo, con el enlace para
   * elegir su contraseña (prioridad alta: sin él no puede entrar).
   */
  async queueBienvenidaEquipo(
    to: string,
    data: {
      clientName: string;
      businessName: string;
      enlaceContrasena: string;
      expiryHours: number;
    }
  ): Promise<CorreoEncolado> {
    return this.queueEmail({
      to,
      template: "bienvenida-equipo",
      data,
      subject: `Ya tienes acceso al equipo de ${data.businessName}`,
      priority: "high",
    });
  }

  /** Aviso de alta con un correo que ya tiene cuenta (prioridad alta). */
  async queueRegistroDuplicado(
    to: string,
    data: { clientName: string; recoveryLink: string }
  ): Promise<CorreoEncolado> {
    return this.queueEmail({
      to,
      template: "registro-duplicado",
      data: { ...data, loginLink: `${this.appUrl()}/login` },
      subject: "Ya tienes una cuenta en BeautySpot",
      priority: "high",
    });
  }

  /**
   * Aviso al titular de que se bloqueó el acceso a su cuenta (prioridad alta).
   * `desdeTodas` distingue el bloqueo de la cuenta entera del de una IP.
   */
  async queueCuentaBloqueada(
    to: string,
    data: { clientName: string; minutos: number; desdeTodas: boolean }
  ): Promise<CorreoEncolado> {
    return this.queueEmail({
      to,
      template: "cuenta-bloqueada",
      data: { ...data, recoveryLink: `${this.appUrl()}/forgot-password` },
      subject: "Bloqueamos el acceso a tu cuenta de BeautySpot",
      priority: "high",
    });
  }

  /** Resumen del mes del negocio (prioridad baja). Los importes van en número. */
  async queueMonthlyReport(
    to: string,
    data: {
      businessName: string;
      month: string;
      year: string;
      totalRevenue: number;
      totalAppointments: number;
      topService: string;
      topServiceRevenue: number;
      clientName: string;
    }
  ): Promise<CorreoEncolado> {
    return this.queueEmail({
      to,
      template: "monthly-report",
      data: { ...data, enlaceReportes: `${this.appUrl()}/dashboard/analytics` },
      subject: `Así fue ${data.month} en ${data.businessName}`,
      priority: "low",
    });
  }
}

import { Processor, WorkerHost, OnWorkerEvent } from "@nestjs/bullmq";
import { Logger } from "@nestjs/common";
import { Job } from "bullmq";
import { AdjuntoDeFactura, EmailService } from "../email.service";

/** Datos de un trabajo de la cola de emails: destinatario, plantilla, contexto y prioridad. */
export interface EmailJobData {
  to: string;
  subject: string;
  template: string;
  context?: Record<string, unknown>;
  priority?: "high" | "normal" | "low";
  retryCount?: number;
  /** PDF de la factura, que se pide al enviar. */
  adjunto?: AdjuntoDeFactura;
}

/** Worker de BullMQ que envía los correos encolados y registra su resultado. */
@Processor("emails")
export class SendEmailProcessor extends WorkerHost {
  private readonly logger = new Logger(SendEmailProcessor.name);

  constructor(private readonly emailService: EmailService) {
    super();
  }

  /** Registra en log cuando un trabajo empieza a procesarse. */
  @OnWorkerEvent("active")
  onActive(job: Job<EmailJobData>) {
    this.logger.debug(
      `Job ${job.id} está siendo procesado. Email para: ${job.data.to}`
    );
  }

  /** Registra en log cuando un trabajo se completa. */
  @OnWorkerEvent("completed")
  onCompleted(job: Job<EmailJobData>, result: { messageId?: string }) {
    this.logger.debug(
      `Job ${job.id} completado exitosamente. Resultado: ${JSON.stringify(result)}`
    );
  }

  /** Registra el error cuando un trabajo falla. */
  @OnWorkerEvent("failed")
  onFailed(job: Job<EmailJobData>, error: Error) {
    this.logger.error(
      `Job ${job.id} falló. Email para: ${job.data.to}. Error: ${error.message}`,
      error.stack
    );
  }

  /** Procesa un trabajo de la cola enviando el correo; relanza el error para que BullMQ reintente. */
  async process(job: Job<EmailJobData>) {
    const { to, subject, template, context, adjunto } = job.data;
    // En el último intento la factura sale aunque falte el PDF.
    const ultimoIntento = job.attemptsMade + 1 >= (job.opts?.attempts ?? 1);

    this.logger.log(
      `Procesando email para ${to} con plantilla ${template} (Job ID: ${job.id})`
    );

    try {
      const result = await this.emailService.sendEmail(
        to,
        template,
        context,
        adjunto,
        ultimoIntento
      );

      this.logger.log(
        `Email enviado exitosamente para ${to} (Job ID: ${job.id}, Message ID: ${result.messageId})`
      );

      return {
        success: true,
        messageId: result.messageId,
        to,
        subject,
        template,
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "Error desconocido";
      const errorStack = error instanceof Error ? error.stack : undefined;

      this.logger.error(
        `Error enviando email para ${to} (Job ID: ${job.id}): ${errorMessage}`,
        errorStack
      );
      throw error;
    }
  }
}

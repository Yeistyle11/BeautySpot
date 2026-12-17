import { Injectable, OnModuleDestroy, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  IBaseEvent,
  EVENTS_EXCHANGE,
  DEAD_LETTER_EXCHANGE,
  DEAD_LETTER_QUEUE,
} from "@beautyspot/event-types";
import { randomUUID } from "node:crypto";
import type { ChannelModel, ConfirmChannel } from "amqplib";

/** Lo que tarda como mucho el broker en confirmar una publicación. */
const ESPERA_DE_CONFIRMACION_MS = 10_000;

/** Lo que se exporta de amqplib bajo el import dinámico de un módulo CommonJS. */
interface ModuloAmqp {
  default: { connect(url: string): Promise<ChannelModel> };
}

/** Datos del sobre que quien publica puede fijar. */
export interface OpcionesDeEmision {
  /** Identidad del evento: la misma en cada reintento, para el dedupe. */
  eventId?: string;
  correlationId?: string;
  /** Cuándo ocurrió el hecho; por defecto, ahora. */
  timestamp?: Date;
}

/**
 * Publica eventos de dominio en RabbitMQ y no da uno por publicado hasta que el
 * broker lo confirma. Si no hay confirmación, `emit` lanza: los reintentos y el
 * descarte los decide quien publica (el outbox), que es la fuente de verdad.
 */
@Injectable()
export class EventBusService implements OnModuleDestroy {
  private readonly logger = new Logger(EventBusService.name);
  private connection: ChannelModel | null = null;
  private channel: ConfirmChannel | null = null;
  private conectando: Promise<void> | null = null;
  private cerrando = false;

  constructor(private readonly configService: ConfigService) {
    void this.asegurarConexion();
  }

  /**
   * Abre la conexión y el canal de confirmación si no los hay. Varias llamadas
   * a la vez comparten el mismo intento.
   */
  private asegurarConexion(): Promise<void> {
    if (this.channel || this.cerrando) return Promise.resolve();
    this.conectando ??= this.conectar().finally(() => {
      this.conectando = null;
    });
    return this.conectando;
  }

  private async conectar(): Promise<void> {
    const url = this.configService.get<string>("RABBITMQ_URL");
    if (!url) {
      this.logger.warn("RABBITMQ_URL no configurado, EventBus no operacional");
      return;
    }

    try {
      const amqp = (await import("amqplib")) as unknown as ModuloAmqp;
      const connection = await amqp.default.connect(url);
      // Sin listener, un "error" de la conexión es una excepción no capturada
      // que tumba el proceso.
      connection.on("error", (error: Error) =>
        this.logger.error(`Conexión con RabbitMQ: ${error.message}`)
      );
      connection.on("close", () => this.olvidarConexion("conexión"));

      const channel = await connection.createConfirmChannel();
      channel.on("error", (error: Error) =>
        this.logger.error(`Canal de RabbitMQ: ${error.message}`)
      );
      channel.on("close", () => this.olvidarConexion("canal"));

      await this.declararTopologia(channel);

      this.connection = connection;
      this.channel = channel;
      this.logger.log("RabbitMQ conectado exitosamente");
    } catch (error: unknown) {
      this.connection = null;
      this.channel = null;
      const { message, stack } = this.describeError(error);
      this.logger.error(`Error conectando a RabbitMQ: ${message}`, stack);
    }
  }

  /**
   * Deja la conexión por perdida: el siguiente `emit` (o el chequeo de salud)
   * abre una nueva.
   */
  private olvidarConexion(que: "conexión" | "canal"): void {
    if (!this.channel && !this.connection) return;
    const connection = this.connection;
    this.channel = null;
    this.connection = null;
    // Reconectar abre una conexión nueva: la de un canal caído se cierra para
    // no dejarla viva y huérfana.
    if (que === "canal" && connection) {
      connection.close().catch(() => undefined);
    }
    if (!this.cerrando) {
      this.logger.warn(
        `Se cerró el ${que} con RabbitMQ; se reabre al publicar`
      );
    }
  }

  private async declararTopologia(channel: ConfirmChannel): Promise<void> {
    await channel.assertExchange(DEAD_LETTER_EXCHANGE, "topic", {
      durable: true,
    });
    await channel.assertExchange(EVENTS_EXCHANGE, "topic", { durable: true });

    // Cola terminal: lo que llega aquí no vuelve solo al exchange de eventos.
    // Se inspecciona y se reprocesa con tools/dlq.
    await channel.assertQueue(DEAD_LETTER_QUEUE, { durable: true });
    await channel.bindQueue(DEAD_LETTER_QUEUE, DEAD_LETTER_EXCHANGE, "#");
  }

  /**
   * Publica un evento en el exchange de dominio y espera la confirmación del
   * broker. Lanza si no hay canal, si el broker lo rechaza o si no confirma a
   * tiempo. `eventId` debe repetirse en cada reintento del mismo evento.
   */
  async emit<T>(
    eventType: string,
    payload: T,
    opciones: OpcionesDeEmision = {}
  ): Promise<void> {
    await this.asegurarConexion();
    const channel = this.channel;
    if (!channel) {
      throw new Error("Canal RabbitMQ no disponible, evento no publicado");
    }

    const message: IBaseEvent<T> = {
      eventId: opciones.eventId || randomUUID(),
      eventType,
      timestamp: opciones.timestamp ?? new Date(),
      correlationId: opciones.correlationId || randomUUID(),
      payload,
    };

    await this.publicarConConfirmacion(channel, eventType, message);
  }

  private publicarConConfirmacion<T>(
    channel: ConfirmChannel,
    eventType: string,
    message: IBaseEvent<T>
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      // Si el canal se cae sin llegar a contestar, amqplib no siempre rechaza
      // la confirmación pendiente: el plazo evita esperarla para siempre.
      const plazo = setTimeout(
        () =>
          reject(
            new Error(
              `RabbitMQ no confirmó ${eventType} en ${ESPERA_DE_CONFIRMACION_MS} ms`
            )
          ),
        ESPERA_DE_CONFIRMACION_MS
      );

      try {
        channel.publish(
          EVENTS_EXCHANGE,
          eventType,
          Buffer.from(JSON.stringify(message)),
          {
            persistent: true,
            contentType: "application/json",
            timestamp: Date.now(),
            messageId: message.eventId,
            // También en las propiedades: el aparcado de reintentos y la cola
            // de fallidos la conservan sin tener que parsear el cuerpo.
            correlationId: message.correlationId,
          },
          (error: unknown) => {
            clearTimeout(plazo);
            if (error) {
              reject(
                new Error(
                  `RabbitMQ rechazó ${eventType}: ${this.describeError(error).message}`
                )
              );
              return;
            }
            resolve();
          }
        );
      } catch (error: unknown) {
        // publish lanza en el acto si el canal ya está cerrado.
        clearTimeout(plazo);
        this.olvidarConexion("canal");
        reject(error);
      }
    });
  }

  private describeError(error: unknown): { message: string; stack?: string } {
    if (error instanceof Error) {
      return { message: error.message, stack: error.stack };
    }
    return { message: String(error) };
  }

  /** Si hay un canal abierto en este momento. */
  isConnected(): boolean {
    return this.channel !== null;
  }

  /**
   * Comprueba la conexión intentando abrirla si se había perdido, para que el
   * chequeo de salud no dependa de que alguien haya publicado antes.
   */
  async comprobarConexion(): Promise<boolean> {
    await this.asegurarConexion();
    return this.isConnected();
  }

  async onModuleDestroy(): Promise<void> {
    this.cerrando = true;
    try {
      if (this.channel) await this.channel.close();
      if (this.connection) await this.connection.close();
      this.logger.log("RabbitMQ desconectado exitosamente");
    } catch (error: unknown) {
      const { message } = this.describeError(error);
      this.logger.error(`Error cerrando conexión RabbitMQ: ${message}`);
    } finally {
      this.channel = null;
      this.connection = null;
    }
  }
}

import { Logger } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import type { Channel, ConsumeMessage } from "amqplib";
// Solo tipos: los servicios que no consumen eventos no traen la librería.
import type {
  MessageHandlerErrorBehavior,
  RabbitMQConfig,
} from "@golevelup/nestjs-rabbitmq";
import {
  COLA_DE_ESPERA,
  DEAD_LETTER_EXCHANGE,
  EVENTS_EXCHANGE,
  REINTENTOS_EXCHANGE,
  nombreDeCola,
  type NombreDeEvento,
} from "@beautyspot/event-types";

/** Lo que espera un evento aparcado antes de volver a su consumidor. */
export const ESPERA_ENTRE_REINTENTOS_MS = 60_000;

/** Reintentos de un evento que falla antes de mandarlo a la cola de fallidos. */
export const MAXIMO_DE_REINTENTOS = 5;

/** Cabecera que cuenta los reintentos de un evento. */
export const CABECERA_DE_REINTENTOS = "x-reintentos";

const logger = new Logger("Suscripciones");

/**
 * Configuración de RabbitMQ común a todos los consumidores: los exchanges, la
 * cola de espera de los reintentos y, para cualquier suscripción que no use
 * `suscripcion()`, rechazar sin reencolar (va a la cola de fallidos), nunca
 * reencolar en bucle.
 */
export function opcionesDeRabbitMQ(config: ConfigService): RabbitMQConfig {
  return {
    exchanges: [
      { name: EVENTS_EXCHANGE, type: "topic" },
      { name: DEAD_LETTER_EXCHANGE, type: "topic" },
      { name: REINTENTOS_EXCHANGE, type: "fanout" },
    ],
    queues: [
      {
        name: COLA_DE_ESPERA,
        exchange: REINTENTOS_EXCHANGE,
        routingKey: "",
        options: {
          durable: true,
          arguments: {
            "x-message-ttl": ESPERA_ENTRE_REINTENTOS_MS,
            // El exchange por defecto entrega a la cola cuyo nombre es la
            // routing key, que es la del consumidor que aparcó el evento.
            "x-dead-letter-exchange": "",
          },
        },
      },
    ],
    uri: config.get<string>("RABBITMQ_URL") ?? "amqp://localhost:5672",
    connectionInitOptions: { wait: false },
    // El enum de la librería solo existe en tiempo de ejecución en los
    // servicios que la traen; su valor es la propia cadena.
    defaultSubscribeErrorBehavior: "NACK" as MessageHandlerErrorBehavior,
  };
}

/**
 * Opciones de `@RabbitSubscribe` para que `servicio` consuma `evento` en su
 * propia cola. Si el handler lanza, el evento se aparca y vuelve a intentarse
 * hasta `MAXIMO_DE_REINTENTOS` veces; agotados, va a la cola de fallidos.
 */
export function suscripcion(servicio: string, evento: NombreDeEvento) {
  const cola = nombreDeCola(servicio, evento);
  return {
    exchange: EVENTS_EXCHANGE,
    routingKey: evento,
    queue: cola,
    queueOptions: { deadLetterExchange: DEAD_LETTER_EXCHANGE },
    errorHandler: reintentarMasTarde(cola),
  };
}

/** Manejador de error que aparca el evento en la cola de espera. */
export function reintentarMasTarde(cola: string) {
  return (channel: Channel, msg: ConsumeMessage, error: unknown): void => {
    const cabeceras = msg.properties.headers ?? {};
    const reintentos = Number(cabeceras[CABECERA_DE_REINTENTOS] ?? 0);
    const motivo = error instanceof Error ? error.message : String(error);

    if (reintentos >= MAXIMO_DE_REINTENTOS) {
      logger.error(
        `${cola}: el evento ${msg.properties.messageId ?? "sin id"} falló ${reintentos + 1} veces, va a la cola de fallidos: ${motivo}`
      );
      // Sin reencolar: la cola lo manda a su dead letter exchange.
      channel.nack(msg, false, false);
      return;
    }

    try {
      channel.publish(REINTENTOS_EXCHANGE, cola, msg.content, {
        persistent: true,
        contentType: msg.properties.contentType,
        messageId: msg.properties.messageId,
        correlationId: msg.properties.correlationId,
        timestamp: msg.properties.timestamp,
        headers: {
          ...cabeceras,
          [CABECERA_DE_REINTENTOS]: reintentos + 1,
          "x-ultimo-error": motivo.slice(0, 500),
        },
      });
      channel.ack(msg);
      logger.warn(
        `${cola}: el evento ${msg.properties.messageId ?? "sin id"} falló (reintento ${reintentos + 1}/${MAXIMO_DE_REINTENTOS} en ${ESPERA_ENTRE_REINTENTOS_MS / 1000} s): ${motivo}`
      );
    } catch (errorAlAparcar: unknown) {
      // Si no se puede aparcar, mejor la cola de fallidos que perderlo.
      logger.error(
        `${cola}: no se pudo aparcar el evento, va a la cola de fallidos: ${
          errorAlAparcar instanceof Error
            ? errorAlAparcar.message
            : String(errorAlAparcar)
        }`
      );
      channel.nack(msg, false, false);
    }
  };
}

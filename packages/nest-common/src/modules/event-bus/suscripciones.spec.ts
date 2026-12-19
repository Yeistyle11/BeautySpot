import type { ConfigService } from "@nestjs/config";
import type { Channel, ConsumeMessage } from "amqplib";
import {
  COLA_DE_ESPERA,
  DEAD_LETTER_EXCHANGE,
  EVENTS_EXCHANGE,
  REINTENTOS_EXCHANGE,
} from "@beautyspot/event-types";
import {
  CABECERA_DE_REINTENTOS,
  ESPERA_ENTRE_REINTENTOS_MS,
  MAXIMO_DE_REINTENTOS,
  opcionesDeRabbitMQ,
  reintentarMasTarde,
  suscripcion,
} from "./suscripciones";

const COLA = "notification.booking.appointment.created";

const canal = () =>
  ({
    publish: jest.fn().mockReturnValue(true),
    ack: jest.fn(),
    nack: jest.fn(),
  }) as unknown as jest.Mocked<Channel>;

const mensaje = (cabeceras: Record<string, unknown> = {}) =>
  ({
    content: Buffer.from('{"eventId":"e-1"}'),
    fields: {},
    properties: {
      headers: cabeceras,
      messageId: "e-1",
      contentType: "application/json",
      correlationId: "c-1",
      timestamp: 123,
    },
  }) as unknown as ConsumeMessage;

describe("opcionesDeRabbitMQ", () => {
  const config = (url?: string) =>
    ({ get: jest.fn().mockReturnValue(url) }) as unknown as ConfigService;

  it("declara los exchanges y la cola de espera que devuelve a su consumidor", () => {
    const opciones = opcionesDeRabbitMQ(config("amqp://broker"));

    expect(opciones.uri).toBe("amqp://broker");
    expect(opciones.exchanges?.map((e) => e.name)).toEqual([
      EVENTS_EXCHANGE,
      DEAD_LETTER_EXCHANGE,
      REINTENTOS_EXCHANGE,
    ]);
    expect(opciones.queues).toEqual([
      expect.objectContaining({
        name: COLA_DE_ESPERA,
        exchange: REINTENTOS_EXCHANGE,
        options: expect.objectContaining({
          arguments: {
            "x-message-ttl": ESPERA_ENTRE_REINTENTOS_MS,
            "x-dead-letter-exchange": "",
          },
        }),
      }),
    ]);
  });

  it("por defecto rechaza sin reencolar y no espera al broker para arrancar", () => {
    const opciones = opcionesDeRabbitMQ(config());

    expect(opciones.defaultSubscribeErrorBehavior).toBe("NACK");
    expect(opciones.connectionInitOptions).toEqual({ wait: false });
    expect(opciones.uri).toBe("amqp://localhost:5672");
  });
});

describe("suscripcion", () => {
  it("usa la cola del servicio, el DLX y el manejador de reintentos", () => {
    const opciones = suscripcion("notification", "booking.appointment.created");

    expect(opciones).toMatchObject({
      exchange: EVENTS_EXCHANGE,
      routingKey: "booking.appointment.created",
      queue: COLA,
      queueOptions: { deadLetterExchange: DEAD_LETTER_EXCHANGE },
    });
    expect(opciones.errorHandler).toEqual(expect.any(Function));
  });
});

describe("reintentarMasTarde", () => {
  it("aparca el evento con la cola como routing key y lo confirma", () => {
    const ch = canal();
    const msg = mensaje({ traza: "x" });

    reintentarMasTarde(COLA)(ch, msg, new Error("core caído"));

    expect(ch.publish).toHaveBeenCalledWith(
      REINTENTOS_EXCHANGE,
      COLA,
      msg.content,
      expect.objectContaining({
        persistent: true,
        messageId: "e-1",
        headers: {
          traza: "x",
          [CABECERA_DE_REINTENTOS]: 1,
          "x-ultimo-error": "core caído",
        },
      })
    );
    expect(ch.ack).toHaveBeenCalledWith(msg);
    expect(ch.nack).not.toHaveBeenCalled();
  });

  it("cuenta los reintentos previos", () => {
    const ch = canal();

    reintentarMasTarde(COLA)(
      ch,
      mensaje({ [CABECERA_DE_REINTENTOS]: 2 }),
      "texto"
    );

    const opciones = ch.publish.mock.calls[0][3] as {
      headers: Record<string, unknown>;
    };
    expect(opciones.headers[CABECERA_DE_REINTENTOS]).toBe(3);
    expect(opciones.headers["x-ultimo-error"]).toBe("texto");
  });

  it("agotados los reintentos, lo rechaza hacia la cola de fallidos", () => {
    const ch = canal();
    const msg = mensaje({ [CABECERA_DE_REINTENTOS]: MAXIMO_DE_REINTENTOS });

    reintentarMasTarde(COLA)(ch, msg, new Error("sigue fallando"));

    expect(ch.publish).not.toHaveBeenCalled();
    expect(ch.nack).toHaveBeenCalledWith(msg, false, false);
  });

  it("si no puede aparcarlo, lo manda a la cola de fallidos en vez de perderlo", () => {
    const ch = canal();
    ch.publish.mockImplementation(() => {
      throw new Error("Channel closed");
    });
    const msg = mensaje();

    reintentarMasTarde(COLA)(ch, msg, new Error("x"));

    expect(ch.ack).not.toHaveBeenCalled();
    expect(ch.nack).toHaveBeenCalledWith(msg, false, false);
  });

  it("tolera un mensaje sin cabeceras", () => {
    const ch = canal();
    const msg = mensaje();
    (msg.properties as { headers?: unknown }).headers = undefined;

    reintentarMasTarde(COLA)(ch, msg, new Error("x"));

    expect(ch.ack).toHaveBeenCalled();
  });
});

import { randomUUID } from "crypto";
import { ConfigService } from "@nestjs/config";
import { EventBusService } from "@beautyspot/nest-common";
import { EVENTS_EXCHANGE } from "@beautyspot/event-types";
import type { ChannelModel } from "amqplib";
const amqp = require("amqplib") as {
  connect(url: string): Promise<ChannelModel>;
};

/**
 * Contra el RabbitMQ real (`npm run test:int`): un evento que ninguna cola
 * recibe no se da por publicado, y en cuanto hay cola, sí.
 */
describe("Integración: publicar un evento sin cola enlazada", () => {
  const url = process.env.RABBITMQ_URL as string;
  /** Una routing key propia, para no cruzarse con colas de otras pruebas. */
  const clave = `prueba.sin-cola.${randomUUID()}`;
  const cola = `prueba.${randomUUID()}`;
  let bus: EventBusService;
  let conexion: ChannelModel;

  beforeAll(async () => {
    bus = new EventBusService({
      get: (k: string) => (k === "RABBITMQ_URL" ? url : undefined),
    } as unknown as ConfigService);
    conexion = await amqp.connect(url);
  });

  afterAll(async () => {
    const canal = await conexion.createChannel();
    await canal.deleteQueue(cola);
    await conexion.close();
    await bus.onModuleDestroy();
  });

  it("lanza mientras nadie ha declarado la cola", async () => {
    await expect(bus.emit(clave, { n: 1 })).rejects.toThrow(
      `Ninguna cola recibe ${clave}`
    );
  });

  it("publica y entrega en cuanto el consumidor declara su cola", async () => {
    const canal = await conexion.createChannel();
    // Exclusiva y no transitoria: RabbitMQ 4 rechaza las colas no durables
    // compartidas, y esta desaparece sola al cerrar la conexión.
    await canal.assertQueue(cola, { exclusive: true });
    await canal.bindQueue(cola, EVENTS_EXCHANGE, clave);

    await bus.emit(clave, { n: 2 }, { eventId: "evt-entregado" });

    const recibido = await canal.get(cola, { noAck: true });
    expect(recibido && JSON.parse(recibido.content.toString())).toMatchObject({
      eventId: "evt-entregado",
      payload: { n: 2 },
    });
  });
});

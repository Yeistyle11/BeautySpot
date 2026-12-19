import { EventEmitter } from "node:events";
import { ConfigService } from "@nestjs/config";
import {
  DEAD_LETTER_EXCHANGE,
  DEAD_LETTER_QUEUE,
  EVENTS_EXCHANGE,
} from "@beautyspot/event-types";
import { EventBusService } from "./event-bus.service";

type Confirmacion = (error: unknown) => void;

/** Canal de confirmación falso: `confirmar` decide qué contesta el broker. */
class CanalFalso extends EventEmitter {
  confirmar: (cb: Confirmacion) => void = (cb) => setImmediate(() => cb(null));
  publish = jest.fn(
    (
      _exchange: string,
      _clave: string,
      _contenido: Buffer,
      _opciones: unknown,
      cb: Confirmacion
    ) => {
      this.confirmar(cb);
      return true;
    }
  );
  assertExchange = jest.fn().mockResolvedValue(undefined);
  assertQueue = jest.fn().mockResolvedValue(undefined);
  bindQueue = jest.fn().mockResolvedValue(undefined);
  close = jest.fn().mockResolvedValue(undefined);
}

class ConexionFalsa extends EventEmitter {
  constructor(public canal: CanalFalso) {
    super();
  }
  createConfirmChannel = jest.fn(() => Promise.resolve(this.canal));
  close = jest.fn().mockResolvedValue(undefined);
}

let conexiones: ConexionFalsa[];
const connect = jest.fn();

// Como el paquete real: CommonJS con connect en la raíz.
jest.mock("amqplib", () => ({
  connect: (url: string) => connect(url),
}));

const config = (url: string | null = "amqp://localhost:5672") =>
  ({ get: jest.fn(() => url ?? undefined) }) as unknown as ConfigService;

/** Prepara las conexiones que irá devolviendo connect, una por llamada. */
function brokerCon(...canales: CanalFalso[]): void {
  conexiones = canales.map((c) => new ConexionFalsa(c));
  connect.mockReset();
  for (const c of conexiones) connect.mockResolvedValueOnce(c);
}

describe("EventBusService", () => {
  let service: EventBusService;

  afterEach(async () => {
    await service?.onModuleDestroy();
    jest.useRealTimers();
  });

  describe("conexión", () => {
    it("abre un canal de confirmación y declara la topología", async () => {
      const canal = new CanalFalso();
      brokerCon(canal);

      service = new EventBusService(config());

      expect(await service.comprobarConexion()).toBe(true);
      expect(connect).toHaveBeenCalledTimes(1);
      expect(conexiones[0].createConfirmChannel).toHaveBeenCalled();
      expect(canal.assertExchange).toHaveBeenCalledWith(
        EVENTS_EXCHANGE,
        "topic",
        { durable: true }
      );
      expect(canal.assertExchange).toHaveBeenCalledWith(
        DEAD_LETTER_EXCHANGE,
        "topic",
        { durable: true }
      );
      expect(canal.bindQueue).toHaveBeenCalledWith(
        DEAD_LETTER_QUEUE,
        DEAD_LETTER_EXCHANGE,
        "#"
      );
    });

    it("sin RABBITMQ_URL no conecta y lo dice", async () => {
      brokerCon();
      service = new EventBusService(config(null));

      expect(await service.comprobarConexion()).toBe(false);
      expect(connect).not.toHaveBeenCalled();
    });

    it("si el broker no está, queda desconectado sin lanzar", async () => {
      connect.mockReset().mockRejectedValue(new Error("ECONNREFUSED"));
      service = new EventBusService(config());

      expect(await service.comprobarConexion()).toBe(false);
      expect(service.isConnected()).toBe(false);
    });

    it("comparte un mismo intento entre llamadas simultáneas", async () => {
      brokerCon(new CanalFalso());
      service = new EventBusService(config());

      await Promise.all([
        service.comprobarConexion(),
        service.comprobarConexion(),
      ]);

      expect(connect).toHaveBeenCalledTimes(1);
    });

    it("al cerrarse la conexión la olvida y reconecta en el siguiente uso", async () => {
      brokerCon(new CanalFalso(), new CanalFalso());
      service = new EventBusService(config());
      await service.comprobarConexion();

      conexiones[0].emit("close");

      expect(service.isConnected()).toBe(false);
      expect(await service.comprobarConexion()).toBe(true);
      expect(connect).toHaveBeenCalledTimes(2);
    });

    it("al cerrarse solo el canal, cierra también su conexión", async () => {
      const canal = new CanalFalso();
      brokerCon(canal, new CanalFalso());
      service = new EventBusService(config());
      await service.comprobarConexion();

      canal.emit("close");

      expect(service.isConnected()).toBe(false);
      expect(conexiones[0].close).toHaveBeenCalled();
    });

    it("un error de la conexión o del canal no tumba el proceso", async () => {
      const canal = new CanalFalso();
      brokerCon(canal);
      service = new EventBusService(config());
      await service.comprobarConexion();

      expect(() =>
        conexiones[0].emit("error", new Error("heartbeat"))
      ).not.toThrow();
      expect(() =>
        canal.emit("error", new Error("PRECONDITION"))
      ).not.toThrow();
    });
  });

  describe("emit", () => {
    it("publica el sobre persistente, sin caducidad, y espera la confirmación", async () => {
      const canal = new CanalFalso();
      brokerCon(canal);
      service = new EventBusService(config());
      const ocurrido = new Date("2026-12-01T10:00:00Z");

      await service.emit(
        "booking.appointment.created",
        { appointmentId: "a-1" },
        { eventId: "e-1", correlationId: "c-1", timestamp: ocurrido }
      );

      const [exchange, clave, contenido, opciones] =
        canal.publish.mock.calls[0];
      expect(exchange).toBe(EVENTS_EXCHANGE);
      expect(clave).toBe("booking.appointment.created");
      expect(JSON.parse(contenido.toString())).toEqual({
        eventId: "e-1",
        eventType: "booking.appointment.created",
        timestamp: ocurrido.toISOString(),
        correlationId: "c-1",
        payload: { appointmentId: "a-1" },
      });
      expect(opciones).toMatchObject({ persistent: true, messageId: "e-1" });
      expect(opciones).not.toHaveProperty("expiration");
    });

    it("genera eventId y correlationId si no se dan", async () => {
      const canal = new CanalFalso();
      brokerCon(canal);
      service = new EventBusService(config());

      await service.emit("x.y", {});

      const cuerpo = JSON.parse(
        (canal.publish.mock.calls[0][2] as Buffer).toString()
      );
      expect(cuerpo.eventId).toEqual(expect.any(String));
      expect(cuerpo.correlationId).toEqual(expect.any(String));
    });

    // BS-120: sin `mandatory`, un evento sin cola desaparecía y el outbox lo
    // daba por publicado.
    it("lanza si ninguna cola recibe el evento", async () => {
      const canal = new CanalFalso();
      // Como RabbitMQ: la devolución llega antes que la confirmación.
      canal.confirmar = (cb) =>
        setImmediate(() => {
          const [, , , opciones] = canal.publish.mock.calls.at(-1)!;
          canal.emit("return", {
            properties: {
              messageId: (opciones as { messageId: string }).messageId,
            },
          });
          cb(null);
        });
      brokerCon(canal);
      service = new EventBusService(config());

      await expect(
        service.emit("x.y", {}, { eventId: "evt-1" })
      ).rejects.toThrow("Ninguna cola recibe x.y");
      expect(canal.publish.mock.calls[0][3]).toMatchObject({ mandatory: true });

      // La devolución se consume: el reintento con cola ya enlazada entra.
      canal.confirmar = (cb) => setImmediate(() => cb(null));
      await expect(
        service.emit("x.y", {}, { eventId: "evt-1" })
      ).resolves.toBeUndefined();
    });

    it("lanza si el broker rechaza el mensaje", async () => {
      const canal = new CanalFalso();
      canal.confirmar = (cb) => setImmediate(() => cb(new Error("nack")));
      brokerCon(canal);
      service = new EventBusService(config());

      await expect(service.emit("x.y", {})).rejects.toThrow(
        "RabbitMQ rechazó x.y: nack"
      );
    });

    it("lanza si el broker no confirma a tiempo", async () => {
      const canal = new CanalFalso();
      canal.confirmar = () => undefined;
      brokerCon(canal);
      service = new EventBusService(config());
      await service.comprobarConexion();
      jest.useFakeTimers();

      const emision = service.emit("x.y", {});
      const comprobacion = expect(emision).rejects.toThrow("no confirmó x.y");
      await jest.advanceTimersByTimeAsync(10_000);

      await comprobacion;
    });

    it("lanza y olvida el canal si publish falla en el acto", async () => {
      const canal = new CanalFalso();
      canal.publish.mockImplementationOnce(() => {
        throw new Error("Channel closed");
      });
      brokerCon(canal);
      service = new EventBusService(config());

      await expect(service.emit("x.y", {})).rejects.toThrow("Channel closed");
      expect(service.isConnected()).toBe(false);
    });

    it("lanza si no hay forma de conectar", async () => {
      connect.mockReset().mockRejectedValue(new Error("ECONNREFUSED"));
      service = new EventBusService(config());

      await expect(service.emit("x.y", {})).rejects.toThrow(
        "Canal RabbitMQ no disponible"
      );
    });

    it("reconecta antes de publicar si se había perdido la conexión", async () => {
      const segundo = new CanalFalso();
      brokerCon(new CanalFalso(), segundo);
      service = new EventBusService(config());
      await service.comprobarConexion();
      conexiones[0].emit("close");

      await service.emit("x.y", {});

      expect(segundo.publish).toHaveBeenCalled();
    });
  });

  describe("onModuleDestroy", () => {
    it("cierra canal y conexión sin avisar de un cierre inesperado", async () => {
      const canal = new CanalFalso();
      brokerCon(canal);
      service = new EventBusService(config());
      await service.comprobarConexion();

      await service.onModuleDestroy();

      expect(canal.close).toHaveBeenCalled();
      expect(conexiones[0].close).toHaveBeenCalled();
      expect(service.isConnected()).toBe(false);
      // Cerrando, no vuelve a conectar.
      expect(await service.comprobarConexion()).toBe(false);
    });

    it("no lanza si el cierre falla", async () => {
      const canal = new CanalFalso();
      canal.close.mockRejectedValue(new Error("ya cerrado"));
      brokerCon(canal);
      service = new EventBusService(config());
      await service.comprobarConexion();

      await expect(service.onModuleDestroy()).resolves.toBeUndefined();
    });
  });
});

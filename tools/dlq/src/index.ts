/**
 * Inspecciona y reprocesa la cola de eventos fallidos (`beautyspot.dlx.dead`).
 * Sin --reprocesar no cambia nada: lee los mensajes y los devuelve a la cola.
 */
import { connect, type ConfirmChannel, type GetMessage } from "amqplib";
import { DEAD_LETTER_QUEUE } from "@beautyspot/event-types";
import {
  cabecerasDeReproceso,
  coincide,
  describir,
  destinoDeReproceso,
  type Filtros,
  type MensajeFallido,
} from "./mensajes";

const AYUDA = `Uso: npm run dlq -- [opciones]

Sin opciones lista lo que hay en la cola de fallidos, sin tocarlo.

  --reprocesar        reenvía los que entren en los filtros a su consumidor
  --comprobar         solo cuenta; sale con código 1 si la cola no está vacía
  --evento <clave>    solo ese evento (p. ej. booking.appointment.created)
  --cola <nombre>     solo los que rechazó esa cola (p. ej. notification.booking.appointment.created)
  --id <eventId>      solo ese evento concreto
  --desde <fecha>     solo los que llegaron desde esa fecha (ISO)
  --hasta <fecha>     solo los que llegaron hasta esa fecha (ISO)
  --limite <n>        cuántos mensajes leer como mucho (1000)
  --ayuda             esta ayuda

RABBITMQ_URL dice a qué broker conectarse.`;

interface Opciones extends Filtros {
  reprocesar: boolean;
  comprobar: boolean;
  limite: number;
}

function leerOpciones(argv: string[]): Opciones | null {
  const opciones: Opciones = {
    reprocesar: false,
    comprobar: false,
    limite: 1000,
  };
  for (let i = 0; i < argv.length; i++) {
    const valor = (): string => {
      const v = argv[++i];
      if (!v) throw new Error(`Falta el valor de ${argv[i - 1]}`);
      return v;
    };
    const fecha = (): Date => {
      const texto = valor();
      const d = new Date(texto);
      if (Number.isNaN(d.getTime()))
        throw new Error(`Fecha no válida: ${texto}`);
      return d;
    };
    switch (argv[i]) {
      case "--ayuda":
      case "-h":
        return null;
      case "--reprocesar":
        opciones.reprocesar = true;
        break;
      case "--comprobar":
        opciones.comprobar = true;
        break;
      case "--evento":
        opciones.evento = valor();
        break;
      case "--cola":
        opciones.cola = valor();
        break;
      case "--id":
        opciones.id = valor();
        break;
      case "--desde":
        opciones.desde = fecha();
        break;
      case "--hasta":
        opciones.hasta = fecha();
        break;
      case "--limite":
        opciones.limite = Number(valor());
        if (!Number.isInteger(opciones.limite) || opciones.limite < 1) {
          throw new Error("--limite debe ser un entero positivo");
        }
        break;
      default:
        throw new Error(`Opción desconocida: ${argv[i]}`);
    }
  }
  return opciones;
}

function linea(m: MensajeFallido): string {
  const cuando = m.muertoEn ? m.muertoEn.toISOString() : "?";
  const error = m.ultimoError ? ` — ${m.ultimoError}` : "";
  return `${cuando}  ${m.evento}  ${m.id}\n    cola: ${m.cola ?? "?"} · motivo: ${m.motivo} · reintentos: ${m.reintentos}${error}`;
}

async function reenviar(
  canal: ConfirmChannel,
  mensaje: GetMessage,
  descripcion: MensajeFallido
): Promise<void> {
  const { exchange, routingKey } = destinoDeReproceso(descripcion);
  const p = mensaje.properties;
  canal.publish(exchange, routingKey, mensaje.content, {
    persistent: true,
    contentType: p.contentType,
    messageId: p.messageId,
    correlationId: p.correlationId,
    timestamp: p.timestamp,
    headers: cabecerasDeReproceso(p.headers),
  });
  await canal.waitForConfirms();
}

async function main(): Promise<number> {
  const opciones = leerOpciones(process.argv.slice(2));
  if (!opciones) {
    console.warn(AYUDA);
    return 0;
  }

  const url =
    process.env.RABBITMQ_URL ??
    "amqp://beautyspot:beautyspot123@127.0.0.1:5672";
  const conexion = await connect(url);
  const canal = await conexion.createConfirmChannel();

  try {
    const { messageCount } = await canal.checkQueue(DEAD_LETTER_QUEUE);
    console.warn(`${DEAD_LETTER_QUEUE}: ${messageCount} mensajes`);
    if (opciones.comprobar) return messageCount > 0 ? 1 : 0;
    if (messageCount === 0) return 0;

    // Se leen sin confirmar: hasta el nack final siguen siendo de la cola, y
    // si el proceso muere vuelven a ella solos.
    const leidos: GetMessage[] = [];
    while (leidos.length < opciones.limite) {
      const mensaje = await canal.get(DEAD_LETTER_QUEUE, { noAck: false });
      if (!mensaje) break;
      leidos.push(mensaje);
    }

    let elegidos = 0;
    let reenviados = 0;
    for (const mensaje of leidos) {
      const descripcion = describir(mensaje.content, mensaje.properties);
      if (!coincide(descripcion, opciones)) {
        canal.nack(mensaje, false, true);
        continue;
      }
      elegidos++;
      console.warn(linea(descripcion));

      if (!opciones.reprocesar) {
        canal.nack(mensaje, false, true);
        continue;
      }
      try {
        await reenviar(canal, mensaje, descripcion);
        canal.ack(mensaje);
        reenviados++;
      } catch (error: unknown) {
        canal.nack(mensaje, false, true);
        console.error(
          `  no se pudo reenviar ${descripcion.id}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    console.warn(
      opciones.reprocesar
        ? `\n${reenviados} de ${elegidos} reenviados a su consumidor.`
        : `\n${elegidos} de ${leidos.length} leídos coinciden. Nada se ha movido; --reprocesar los reenvía.`
    );
    return reenviados < elegidos && opciones.reprocesar ? 1 : 0;
  } finally {
    await canal.close().catch(() => undefined);
    await conexion.close().catch(() => undefined);
  }
}

main().then(
  (codigo) => process.exit(codigo),
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
);

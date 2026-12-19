import { COLA_DE_ESPERA, EVENTS_EXCHANGE } from "@beautyspot/event-types";

/** Una entrada de la cabecera `x-death` que pone RabbitMQ al desviar un mensaje. */
interface Muerte {
  queue?: string;
  reason?: string;
  count?: number;
  time?: { value?: number } | Date | number;
}

/** Lo que interesa de un mensaje de la cola de fallidos. */
export interface MensajeFallido {
  id: string;
  evento: string;
  /** Cola del consumidor que lo rechazó, o null si no se sabe. */
  cola: string | null;
  /** Por qué llegó: `rejected` (el handler falló), `expired`, … */
  motivo: string;
  ultimoError: string | null;
  reintentos: number;
  /** Cuándo llegó, si RabbitMQ lo anotó. */
  muertoEn: Date | null;
}

/** Dónde se vuelve a publicar un evento para reprocesarlo. */
export interface Destino {
  exchange: string;
  routingKey: string;
}

export interface Filtros {
  evento?: string;
  cola?: string;
  id?: string;
  desde?: Date;
  hasta?: Date;
}

type Cabeceras = Record<string, unknown>;

/** Las propiedades de amqplib que se leen, sin depender de su tipo completo. */
export interface PropiedadesLeidas {
  messageId?: string;
  headers?: Cabeceras;
}

function muertes(cabeceras: Cabeceras): Muerte[] {
  const crudo = cabeceras["x-death"];
  return Array.isArray(crudo) ? (crudo as Muerte[]) : [];
}

function fecha(valor: Muerte["time"]): Date | null {
  if (valor instanceof Date) return valor;
  if (typeof valor === "number") return new Date(valor * 1000);
  if (valor && typeof valor.value === "number") {
    return new Date(valor.value * 1000);
  }
  return null;
}

/**
 * La muerte que lo trajo aquí. Las entradas van de la más reciente a la más
 * antigua, y las de la cola de espera (un reintento que caducó y volvió a su
 * consumidor) no cuentan: no son un fallo.
 */
function ultimaMuerte(cabeceras: Cabeceras): Muerte | null {
  return muertes(cabeceras).find((m) => m.queue !== COLA_DE_ESPERA) ?? null;
}

function tipoDeEvento(contenido: Buffer): string {
  try {
    const cuerpo = JSON.parse(contenido.toString("utf8")) as {
      eventType?: unknown;
    };
    return typeof cuerpo.eventType === "string" ? cuerpo.eventType : "?";
  } catch {
    return "?";
  }
}

/** Resume un mensaje de la cola de fallidos. */
export function describir(
  contenido: Buffer,
  propiedades: PropiedadesLeidas
): MensajeFallido {
  const cabeceras = propiedades.headers ?? {};
  const muerte = ultimaMuerte(cabeceras);
  const error = cabeceras["x-ultimo-error"];
  return {
    id: propiedades.messageId ?? "sin id",
    evento: tipoDeEvento(contenido),
    cola: muerte?.queue ?? null,
    motivo: muerte?.reason ?? "publicado directamente",
    ultimoError: typeof error === "string" ? error : null,
    reintentos: Number(cabeceras["x-reintentos"] ?? 0),
    muertoEn: fecha(muerte?.time),
  };
}

/** Si el mensaje entra en los filtros pedidos. */
export function coincide(mensaje: MensajeFallido, filtros: Filtros): boolean {
  if (filtros.id && mensaje.id !== filtros.id) return false;
  if (filtros.evento && mensaje.evento !== filtros.evento) return false;
  if (filtros.cola && mensaje.cola !== filtros.cola) return false;
  if (filtros.desde || filtros.hasta) {
    if (!mensaje.muertoEn) return false;
    if (filtros.desde && mensaje.muertoEn < filtros.desde) return false;
    if (filtros.hasta && mensaje.muertoEn > filtros.hasta) return false;
  }
  return true;
}

/**
 * Adónde reenviarlo: a la cola del consumidor que falló, por el exchange por
 * defecto, para que no lo reciban otra vez los que ya lo procesaron. Si no se
 * sabe qué consumidor fue, al exchange de eventos con su routing key: cada
 * consumidor descarta por `eventId` lo que ya aplicó.
 */
export function destinoDeReproceso(mensaje: MensajeFallido): Destino {
  if (mensaje.cola) return { exchange: "", routingKey: mensaje.cola };
  return { exchange: EVENTS_EXCHANGE, routingKey: mensaje.evento };
}

/**
 * Las cabeceras con que vuelve a publicarse: sin el rastro de muertes ni el
 * contador, para que tenga otra vez todos sus reintentos.
 */
export function cabecerasDeReproceso(cabeceras: Cabeceras = {}): Cabeceras {
  const limpias: Cabeceras = {};
  for (const [clave, valor] of Object.entries(cabeceras)) {
    if (clave.startsWith("x-")) continue;
    limpias[clave] = valor;
  }
  return limpias;
}

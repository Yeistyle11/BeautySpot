import { AsyncLocalStorage } from "async_hooks";
import { randomUUID } from "crypto";
import { ServiceUnavailableException } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";

/** Cabecera que transporta el identificador de la petición entre servicios. */
export const REQUEST_ID_HEADER = "x-request-id";

/**
 * Cabecera con el instante (epoch en ms) a partir del cual nadie espera ya la
 * respuesta. La pone el gateway según su propio tiempo límite y cada servicio
 * la reenvía en sus llamadas internas.
 */
export const DEADLINE_HEADER = "x-deadline";

/** Lo más lejos que se acepta un deadline entrante, por si llega disparatado. */
export const DEADLINE_MAXIMO_MS = 30_000;

/**
 * Forma de un identificador aceptable: el UUID del gateway o el de un
 * cliente razonable. Cualquier otra cosa se sustituye, porque acaba en cada
 * línea de log y en cada evento.
 */
const ID_VALIDO = /^[A-Za-z0-9-]{1,64}$/;

/** Datos que acompañan a una petición durante todo su recorrido. */
export interface ContextoPeticion {
  requestId: string;
  /** Epoch en ms a partir del cual la respuesta ya no le sirve a nadie. */
  deadline?: number;
}

const almacen = new AsyncLocalStorage<ContextoPeticion>();

/** Identificador de la petición en curso, si la hay. */
export function requestIdActual(): string | undefined {
  return almacen.getStore()?.requestId;
}

/** Deadline de la petición en curso, si quien llamó puso uno. */
export function deadlineActual(): number | undefined {
  return almacen.getStore()?.deadline;
}

/**
 * Milisegundos que quedan antes del deadline de la petición en curso, o
 * `undefined` si no hay deadline (un evento, un trabajo programado).
 */
export function tiempoRestanteMs(): number | undefined {
  const deadline = deadlineActual();
  return deadline === undefined ? undefined : deadline - Date.now();
}

/**
 * Si quien hizo la petición sigue esperando la respuesta. Se consulta antes
 * de escribir algo que el usuario no verá confirmado si ya se le dio un 504.
 */
export function quedaTiempo(): boolean {
  const restante = tiempoRestanteMs();
  return restante === undefined || restante > 0;
}

/**
 * Lanza un 503 si quien hizo la petición ya no espera la respuesta. Va justo
 * antes de la escritura: confirmar algo cuando el gateway ya respondió 504
 * deja al usuario reintentando contra lo que en realidad sí se guardó.
 */
export function exigirTiempoRestante(): void {
  if (quedaTiempo()) return;
  throw new ServiceUnavailableException(
    "La operación tardó demasiado y no se completó. Vuelve a intentarlo."
  );
}

/** Si un identificador entrante puede usarse tal cual. */
export function esRequestIdValido(valor: unknown): valor is string {
  return typeof valor === "string" && ID_VALIDO.test(valor);
}

/** Ejecuta `fn` con el contexto indicado disponible en toda su cadena async. */
export function conContextoPeticion<T>(
  contexto: ContextoPeticion,
  fn: () => T
): T {
  return almacen.run(contexto, fn);
}

/** El deadline de la cabecera, si es un número y no está más lejos del máximo. */
function leerDeadline(valor: unknown): number | undefined {
  if (typeof valor !== "string" || !/^\d{1,15}$/.test(valor)) return undefined;
  const deadline = Number(valor);
  return deadline <= Date.now() + DEADLINE_MAXIMO_MS ? deadline : undefined;
}

/**
 * Asocia un identificador a cada petición, lo mantiene disponible durante su
 * procesamiento y lo devuelve en la respuesta. Respeta el que llegue en la
 * cabecera si tiene forma de identificador, y guarda el deadline si lo trae.
 */
export function requestContextMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const entrante = req.headers[REQUEST_ID_HEADER];
  const requestId = esRequestIdValido(entrante) ? entrante : randomUUID();
  const deadline = leerDeadline(req.headers[DEADLINE_HEADER]);

  req.headers[REQUEST_ID_HEADER] = requestId;
  res.setHeader(REQUEST_ID_HEADER, requestId);

  conContextoPeticion(
    deadline === undefined ? { requestId } : { requestId, deadline },
    () => next()
  );
}

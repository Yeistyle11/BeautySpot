import * as jwt from "jsonwebtoken";
import { assertJwtSecret } from "./assert-jwt-secret";

/** Lo mínimo de ConfigService que hace falta para leer un secreto. */
interface LectorDeConfig {
  get<T = string>(clave: string): T | undefined;
}

/**
 * Sufijo de la variable con el secreto anterior durante una rotación:
 * `JWT_SECRET_ANTERIOR`, `INTERNAL_API_SECRET_ANTERIOR`… Se firma y se envía
 * siempre con el actual; el anterior solo se acepta, hasta que se retira.
 */
export const SUFIJO_SECRETO_ANTERIOR = "_ANTERIOR";

/** Código con el que el guard rechaza un secreto interno que no reconoce. */
export const CODIGO_SECRETO_INTERNO_RECHAZADO = "INTERNAL_SECRET_REJECTED";

/** El secreto anterior de una rotación en curso, o undefined si no la hay. */
export function secretoAnterior(
  config: LectorDeConfig,
  nombre: string
): string | undefined {
  const valor = config.get<string>(`${nombre}${SUFIJO_SECRETO_ANTERIOR}`);
  return valor ? valor : undefined;
}

/** El secreto actual y, si hay una rotación en curso, el anterior. */
export function secretosVigentes(
  config: LectorDeConfig,
  nombre: string
): string[] {
  const actual = config.get<string>(nombre);
  const anterior = secretoAnterior(config, nombre);
  return [actual, anterior].filter((s): s is string => Boolean(s));
}

/**
 * Los secretos JWT con los que se acepta verificar, validados como el actual:
 * un anterior débil o corto se rechaza igual.
 */
export function secretosJwtVigentes(
  config: LectorDeConfig,
  nombre: string
): string[] {
  const actual = assertJwtSecret(config.get<string>(nombre), nombre);
  const anterior = secretoAnterior(config, nombre);
  return anterior
    ? [actual, assertJwtSecret(anterior, `${nombre}${SUFIJO_SECRETO_ANTERIOR}`)]
    : [actual];
}

/**
 * Devuelve lo que dé `verificar` con el primer secreto que lo acepte. Si ninguno
 * lo hace, propaga el error del actual, que es el que describe el token de
 * verdad (caducado, mal formado…). Un token caducado no se reintenta: ya se
 * verificó su firma, y otro secreto no lo va a rejuvenecer.
 */
export function probarSecretos<T>(
  secretos: string[],
  verificar: (secreto: string) => T
): T {
  let primerError: unknown;
  for (const secreto of secretos) {
    try {
      return verificar(secreto);
    } catch (error) {
      primerError ??= error;
      if (error instanceof jwt.TokenExpiredError) throw error;
    }
  }
  throw (
    primerError ?? new jwt.JsonWebTokenError("Sin secreto con que verificar")
  );
}

/** Verifica un JWT HS256 con el primero de los secretos que lo acepte. */
export function verificarConAlguno<T extends object = jwt.JwtPayload>(
  token: string,
  secretos: string[],
  opciones: jwt.VerifyOptions = {}
): T {
  return probarSecretos(
    secretos,
    (secreto) =>
      jwt.verify(token, secreto, { algorithms: ["HS256"], ...opciones }) as T
  );
}

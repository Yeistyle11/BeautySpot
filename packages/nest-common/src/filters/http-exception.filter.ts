import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from "@nestjs/common";
import { Response } from "express";
import {
  esIdentificadorInvalido,
  esViolacionDeCatalogo,
} from "../database/errores-de-postgres";

/**
 * Filtro global que normaliza cualquier excepción al sobre de error uniforme,
 * registra solo los 5xx y traduce a 4xx lo que el driver delata como entrada
 * inválida: el id que no es UUID, el valor fuera de catálogo.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    // Un manejador de eventos de RabbitMQ no tiene respuesta que escribir: se
    // relanza para que el consumidor lo reintente y, agotados los reintentos,
    // lo mande a la cola de fallidos.
    if (host.getType() !== "http") throw exception;

    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    // Quien ya respondió (el proxy del gateway al propagar un cuerpo del
    // backend) no puede recibir un segundo cuerpo: escribirlo revienta con
    // ERR_HTTP_HEADERS_SENT y tapa el error original en el log.
    if (response.headersSent) {
      this.logger.error(
        exception instanceof Error ? exception.stack : String(exception)
      );
      return;
    }

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = "Error interno del servidor";
    let code = "INTERNAL_ERROR";
    let details: Record<string, string[]> | undefined;

    if (esIdentificadorInvalido(exception)) {
      statusCode = HttpStatus.BAD_REQUEST;
      code = "VALIDATION_ERROR";
      message = "El identificador no es válido";
    } else if (esViolacionDeCatalogo(exception)) {
      statusCode = HttpStatus.BAD_REQUEST;
      code = "VALIDATION_ERROR";
      message = exception.constraint
        ? `El valor enviado no está admitido (${exception.constraint})`
        : "El valor enviado no está admitido";
    } else if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      const exResponse = exception.getResponse();
      let codigoPropio: string | undefined;

      if (typeof exResponse === "object" && exResponse !== null) {
        const resp = exResponse as Record<string, unknown>;
        const sobre = resp.error as
          | { code?: string; message?: string }
          | undefined;
        if (Array.isArray(resp.message)) {
          details = { validation: resp.message as string[] };
          message = "Error de validación";
          code = "VALIDATION_ERROR";
        } else if (sobre?.message) {
          // La excepción ya trae el sobre formado.
          message = sobre.message;
          codigoPropio = sobre.code;
        } else {
          message = (resp.message as string) || exception.message;
        }
      } else {
        message = exception.message;
      }

      if (statusCode === HttpStatus.UNAUTHORIZED) code = "AUTH_UNAUTHORIZED";
      if (statusCode === HttpStatus.FORBIDDEN) code = "AUTH_FORBIDDEN";
      if (statusCode === HttpStatus.NOT_FOUND) {
        code = "NOT_FOUND";
        // El "Cannot GET /ruta" de Express se sustituye por el texto propio.
        if (/^Cannot [A-Z]+ /.test(message)) {
          message = "Recurso no encontrado";
        }
      }
      if (statusCode === HttpStatus.BAD_REQUEST) code = "VALIDATION_ERROR";
      if (statusCode === HttpStatus.CONFLICT) code = "CONFLICT";
      if (statusCode === HttpStatus.TOO_MANY_REQUESTS)
        code = "RATE_LIMIT_EXCEEDED";

      if (codigoPropio) code = codigoPropio;
    }

    if (statusCode >= 500) {
      this.logger.error(
        exception instanceof Error ? exception.stack : String(exception)
      );
    }

    response.status(statusCode).json({
      success: false,
      error: { code, message, details },
      statusCode,
      timestamp: new Date().toISOString(),
    });
  }
}

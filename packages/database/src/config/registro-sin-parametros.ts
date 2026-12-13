import { AbstractLogger, LogLevel, LogMessage } from "typeorm";

/**
 * Logger de TypeORM que escribe el SQL pero nunca sus parámetros. Los de
 * TypeORM los añaden como comentario (`-- PARAMETERS: [...]`), y una consulta
 * lenta o fallida acabaría volcando en los logs de producción lo que llevaba:
 * el token crudo de un reseteo, el hash de una contraseña, el contacto de un
 * cliente. El SQL basta para saber qué consulta fue.
 */
export class RegistroSinParametros extends AbstractLogger {
  protected writeLog(
    level: LogLevel,
    logMessage: LogMessage | string | number | (LogMessage | string | number)[]
  ): void {
    const mensajes = this.prepareLogMessages(logMessage, {
      highlightSql: false,
      appendParameterAsComment: false,
      addColonToPrefix: true,
    });

    for (const mensaje of mensajes) {
      const tiempo = mensaje.additionalInfo?.time;
      const linea = [
        "[typeorm]",
        mensaje.prefix,
        mensaje.message,
        typeof tiempo === "number" ? `(${tiempo} ms)` : undefined,
      ]
        .filter((parte) => parte !== undefined && parte !== "")
        .join(" ");

      if (level === "error") console.error(linea);
      else if (level === "warn") console.warn(linea);
      else process.stdout.write(`${linea}\n`);
    }
  }
}

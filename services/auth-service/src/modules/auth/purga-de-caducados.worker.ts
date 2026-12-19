import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";
import { borrarEnLotes } from "@beautyspot/database";

const INTERVALO_MS = 6 * 60 * 60 * 1000;

/**
 * Días que un enlace caducado sigue guardado: mientras tanto, quien lo abre
 * sabe que caducó en vez de leer que no existe.
 */
export const DIAS_DE_ENLACES_CADUCADOS = 7;

/**
 * Días sin intentos tras los que se olvida el historial de fallos de una
 * cuenta desde una IP, también lo que alarga su siguiente bloqueo.
 */
export const DIAS_DE_BLOQUEOS_INACTIVOS = 30;

/**
 * Días que se conserva el registro de auditoría por defecto; se cambia con
 * AUDIT_LOGS_RETENTION_DAYS.
 */
export const DIAS_DE_AUDITORIA = 365;

/** Lo que borra cada pasada: tabla, días que conserva y consulta por lotes. */
interface Purga {
  tabla: string;
  dias: number;
  sql: string;
}

const PURGAS_FIJAS: Purga[] = [
  {
    tabla: "email_verifications",
    dias: DIAS_DE_ENLACES_CADUCADOS,
    sql: `DELETE FROM "email_verifications" WHERE ctid IN (
            SELECT ctid FROM "email_verifications"
             WHERE "expires_at" < now() - make_interval(days => $1) LIMIT $2)`,
  },
  {
    tabla: "password_resets",
    dias: DIAS_DE_ENLACES_CADUCADOS,
    sql: `DELETE FROM "password_resets" WHERE ctid IN (
            SELECT ctid FROM "password_resets"
             WHERE "expires_at" < now() - make_interval(days => $1) LIMIT $2)`,
  },
  {
    tabla: "bloqueos_de_acceso",
    dias: DIAS_DE_BLOQUEOS_INACTIVOS,
    sql: `DELETE FROM "bloqueos_de_acceso" WHERE ctid IN (
            SELECT ctid FROM "bloqueos_de_acceso"
             WHERE ("bloqueado_hasta" IS NULL OR "bloqueado_hasta" < now())
               AND "updated_at" < now() - make_interval(days => $1) LIMIT $2)`,
  },
];

const SQL_DE_AUDITORIA = `DELETE FROM "audit_logs" WHERE ctid IN (
  SELECT ctid FROM "audit_logs"
   WHERE "created_at" < now() - make_interval(days => $1) LIMIT $2)`;

/**
 * Borra cada seis horas los enlaces de verificación y recuperación caducados,
 * los bloqueos de acceso sin actividad y la auditoría que pasa de su
 * retención. Se desactiva con AUTH_PURGE_ENABLED=false.
 */
@Injectable()
export class PurgaDeCaducadosWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PurgaDeCaducadosWorker.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly purgas: Purga[];

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly config: ConfigService
  ) {
    const crudo = Number(this.config.get("AUDIT_LOGS_RETENTION_DAYS"));
    const diasDeAuditoria =
      Number.isInteger(crudo) && crudo > 0 ? crudo : DIAS_DE_AUDITORIA;
    this.purgas = [
      ...PURGAS_FIJAS,
      { tabla: "audit_logs", dias: diasDeAuditoria, sql: SQL_DE_AUDITORIA },
    ];
  }

  onModuleInit(): void {
    if (this.config.get<string>("AUTH_PURGE_ENABLED") === "false") return;
    this.timer = setInterval(() => void this.purgar(), INTERVALO_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Una pasada por cada tabla; el fallo de una no detiene las demás. */
  async purgar(): Promise<Record<string, number>> {
    const borradas: Record<string, number> = {};
    for (const { tabla, dias, sql } of this.purgas) {
      try {
        borradas[tabla] = await borrarEnLotes(this.dataSource, sql, [dias]);
        if (borradas[tabla]) {
          this.logger.log(`Purgadas ${borradas[tabla]} filas de ${tabla}`);
        }
      } catch (error: unknown) {
        borradas[tabla] = 0;
        this.logger.warn(
          `No se pudo purgar ${tabla}: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }
    return borradas;
  }
}

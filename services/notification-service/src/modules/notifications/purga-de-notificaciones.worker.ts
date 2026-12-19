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

/** Días que se conserva un aviso ya leído (NOTIFICATIONS_READ_RETENTION_DAYS). */
export const DIAS_DE_LEIDAS = 90;

/** Días que se conserva cualquier aviso, leído o no (NOTIFICATIONS_RETENTION_DAYS). */
export const DIAS_DE_CUALQUIERA = 365;

/**
 * Borra cada seis horas los avisos leídos que pasan de su retención y
 * cualquier aviso que pasa de la suya. Se desactiva con
 * NOTIFICATIONS_PURGE_ENABLED=false.
 */
@Injectable()
export class PurgaDeNotificacionesWorker
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PurgaDeNotificacionesWorker.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly diasDeLeidas: number;
  private readonly diasDeCualquiera: number;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly config: ConfigService
  ) {
    this.diasDeLeidas = this.dias(
      "NOTIFICATIONS_READ_RETENTION_DAYS",
      DIAS_DE_LEIDAS
    );
    this.diasDeCualquiera = this.dias(
      "NOTIFICATIONS_RETENTION_DAYS",
      DIAS_DE_CUALQUIERA
    );
  }

  onModuleInit(): void {
    if (this.config.get<string>("NOTIFICATIONS_PURGE_ENABLED") === "false") {
      return;
    }
    this.timer = setInterval(() => void this.purgar(), INTERVALO_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Una pasada; si falla, queda en el log y se intenta en la siguiente. */
  async purgar(): Promise<number> {
    try {
      const borradas = await borrarEnLotes(
        this.dataSource,
        `DELETE FROM "notifications" WHERE ctid IN (
           SELECT ctid FROM "notifications"
            WHERE "created_at" < now() - make_interval(days => $2)
               OR ("read" AND "created_at" < now() - make_interval(days => $1))
            LIMIT $3)`,
        [this.diasDeLeidas, this.diasDeCualquiera]
      );
      if (borradas) this.logger.log(`Purgados ${borradas} avisos`);
      return borradas;
    } catch (error: unknown) {
      this.logger.warn(
        `No se pudieron purgar los avisos: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return 0;
    }
  }

  private dias(clave: string, porDefecto: number): number {
    const valor = Number(this.config.get(clave));
    return Number.isInteger(valor) && valor > 0 ? valor : porDefecto;
  }
}

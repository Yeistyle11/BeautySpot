import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";
import { InternalHttpClient } from "@beautyspot/nest-common";
import { NegocioMetricsService } from "./negocio-metrics.service";

const INTERVALO_POR_DEFECTO_MS = 60 * 60 * 1000;

/** Negocios que se resuelven a la vez contra booking en cada tanda. */
const TAMANO_DE_TANDA = 5;

/** Capacidad de un profesional, tal como la devuelve booking. */
interface CapacidadDeProfesional {
  professionalId: string;
  minutosDisponibles: number;
}

/** Materializa cada hora los minutos disponibles de cada profesional. */
@Injectable()
export class CapacidadWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CapacidadWorker.name);
  private readonly intervalMs: number;
  private readonly enabled: boolean;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly http: InternalHttpClient,
    private readonly metrics: NegocioMetricsService,
    configService: ConfigService
  ) {
    const raw = Number(configService.get("CAPACIDAD_INTERVAL_MS"));
    this.intervalMs =
      Number.isFinite(raw) && raw > 0 ? raw : INTERVALO_POR_DEFECTO_MS;
    this.enabled = configService.get<string>("CAPACIDAD_ENABLED") !== "false";
  }

  /**
   * Materializa una vez al arrancar y deja el sondeo periódico, salvo que esté
   * desactivado por configuración. La primera pasada no bloquea el arranque.
   */
  onModuleInit(): void {
    if (!this.enabled) {
      this.logger.warn("Capacidad deshabilitada (CAPACIDAD_ENABLED=false)");
      return;
    }
    this.pasada();
    this.timer = setInterval(() => this.pasada(), this.intervalMs);
    this.logger.log(`Capacidad de agenda iniciada (cada ${this.intervalMs}ms)`);
  }

  /** Una materialización cuyo fallo se registra y no se propaga. */
  private pasada(): void {
    this.materializar().catch((err: Error) => {
      this.logger.error(
        `Error al materializar la capacidad: ${err?.message}`,
        err?.stack
      );
    });
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Pide a booking la capacidad de hoy de cada negocio con actividad y la
   * guarda, resolviendolos en tandas pequenas.
   */
  async materializar(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const dias = await this.diasAbiertos();

      for (let i = 0; i < dias.length; i += TAMANO_DE_TANDA) {
        await Promise.all(
          dias
            .slice(i, i + TAMANO_DE_TANDA)
            .map(({ business_id: businessId, date }) =>
              this.materializarDia(businessId, date)
            )
        );
      }
    } finally {
      this.running = false;
    }
  }

  /**
   * Capacidad de un negocio en un día. Un fallo suyo no puede tumbar la tanda
   * entera: se registra y el resto sigue. Cada pasada repasa los últimos siete
   * días, así que el día que falló se completa en la siguiente.
   */
  private async materializarDia(
    businessId: string,
    date: string
  ): Promise<void> {
    try {
      // pedir, no pedirONulo: que booking no responda es un fallo que se
      // registra, no un día sin capacidad.
      const capacidad = await this.http.pedir<CapacidadDeProfesional[]>(
        "booking",
        `/internal/appointments/capacidad?businessId=${businessId}&date=${date}`
      );
      if (!Array.isArray(capacidad) || capacidad.length === 0) return;

      await this.metrics.fijarCapacidadDelDia(businessId, date, capacidad);
    } catch (err) {
      this.logger.warn(
        `No se pudo materializar la capacidad de ${businessId} el ${date}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }

  /** Negocios y días con movimiento en la última semana. */
  private async diasAbiertos(): Promise<
    { business_id: string; date: string }[]
  > {
    // El dia se pide como texto `YYYY-MM-DD`, que es lo que espera booking.
    return (await this.dataSource.query(
      `SELECT DISTINCT business_id, to_char(date, 'YYYY-MM-DD') AS date
       FROM daily_metrics
       WHERE date >= CURRENT_DATE - INTERVAL '7 days'`
    )) as { business_id: string; date: string }[];
  }
}

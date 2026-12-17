import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CanjesService } from "./canjes.service";

/** Cinco minutos: un canje huérfano no corre prisa, pero no debe olvidarse. */
const INTERVALO_POR_DEFECTO_MS = 5 * 60 * 1000;

/**
 * Pasa periódicamente el barrido de canjes de puntos que se quedaron
 * reservados sin cobro. Es la compensación que no depende de que la
 * devolución en el momento saliera bien.
 */
@Injectable()
export class CanjesHuerfanosWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CanjesHuerfanosWorker.name);
  private readonly intervaloMs: number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private corriendo = false;

  constructor(
    private readonly canjes: CanjesService,
    configService: ConfigService
  ) {
    const crudo = Number(configService.get("CANJES_BARRIDO_INTERVAL_MS"));
    this.intervaloMs =
      Number.isFinite(crudo) && crudo > 0 ? crudo : INTERVALO_POR_DEFECTO_MS;
  }

  onModuleInit(): void {
    this.timer = setInterval(() => {
      this.pasada().catch((err: Error) => {
        this.logger.error(
          `Error inesperado en el barrido de canjes: ${err?.message}`,
          err?.stack
        );
      });
    }, this.intervaloMs);
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Una pasada del barrido, sin solaparse con la anterior. */
  async pasada(): Promise<void> {
    if (this.corriendo) return;
    this.corriendo = true;
    try {
      const { confirmado, devuelto, pendiente } = await this.canjes.barrer();
      if (confirmado + devuelto + pendiente > 0) {
        this.logger.log(
          `Canjes huérfanos: ${confirmado} confirmados, ${devuelto} devueltos, ${pendiente} pendientes`
        );
      }
    } finally {
      this.corriendo = false;
    }
  }
}

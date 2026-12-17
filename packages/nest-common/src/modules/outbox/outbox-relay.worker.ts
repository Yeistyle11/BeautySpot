import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource, In, Repository } from "typeorm";
import { borrarEnLotes } from "@beautyspot/database";
import { EVENTOS_CON_SECRETO } from "@beautyspot/event-types";
import { EventBusService } from "../event-bus/event-bus.service";
import { OutboxMessageEntity, OutboxStatus } from "./outbox-message.entity";

const DEFAULT_POLL_INTERVAL_MS = 2000;
const DEFAULT_BATCH_SIZE = 50;
const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_CONCURRENCY = 10;
const DEFAULT_RETENTION_DAYS = 7;
const MS_POR_DIA = 24 * 60 * 60 * 1000;
/** Cada cuántos sondeos se purgan los mensajes ya publicados. */
const SONDEOS_ENTRE_PURGAS = 300;
/** Lotes como mucho en un sondeo, para no monopolizar el pool con un atasco. */
const MAXIMO_LOTES_POR_SONDEO = 20;
/** Lo más que se espera al sondeo en curso al parar: menos que los 30 s de Docker. */
const ESPERA_MAXIMA_AL_PARAR_MS = 20_000;
/** Espera tras el primer fallo; se dobla en cada intento hasta el tope. */
const RETRASO_BASE_MS = 5000;
const RETRASO_MAXIMO_MS = 5 * 60 * 1000;
/**
 * Cuánto queda apartado un lote reclamado. Holgado frente a lo que tarda en
 * publicarse (cada publicación espera la confirmación como mucho 10 s).
 */
const PLAZO_DE_RECLAMO_MS = 2 * 60 * 1000;

/** Cómo terminó la publicación de un mensaje del lote. */
interface ResultadoDePublicacion {
  mensaje: OutboxMessageEntity;
  error?: string;
}

/** Los campos que se escriben al anotar el desenlace de un mensaje. */
type CambiosDeMensaje = Parameters<
  Repository<OutboxMessageEntity>["update"]
>[1];

/**
 * Sondea la tabla outbox y publica en RabbitMQ lo pendiente. Reclama lotes con
 * `SKIP LOCKED` para que varias instancias no se pisen; agotados los
 * `OUTBOX_MAX_ATTEMPTS` el mensaje queda DEAD. OUTBOX_RELAY_ENABLED lo apaga.
 */
@Injectable()
export class OutboxRelayWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxRelayWorker.name);
  private readonly pollIntervalMs: number;
  private readonly batchSize: number;
  private readonly maxAttempts: number;
  private readonly concurrency: number;
  private readonly retentionDays: number;
  private readonly enabled: boolean;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private sondeoEnCurso: Promise<void> | null = null;
  private deteniendo = false;
  private sondeosDesdePurga = 0;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly eventBus: EventBusService,
    private readonly configService: ConfigService
  ) {
    this.pollIntervalMs = this.getNumberConfig(
      "OUTBOX_RELAY_INTERVAL_MS",
      DEFAULT_POLL_INTERVAL_MS
    );
    this.batchSize = this.getNumberConfig(
      "OUTBOX_RELAY_BATCH_SIZE",
      DEFAULT_BATCH_SIZE
    );
    this.maxAttempts = this.getNumberConfig(
      "OUTBOX_MAX_ATTEMPTS",
      DEFAULT_MAX_ATTEMPTS
    );
    this.concurrency = this.getNumberConfig(
      "OUTBOX_RELAY_CONCURRENCY",
      DEFAULT_CONCURRENCY
    );
    this.retentionDays = this.getNumberConfig(
      "OUTBOX_RETENTION_DAYS",
      DEFAULT_RETENTION_DAYS
    );
    this.enabled =
      this.configService.get<string>("OUTBOX_RELAY_ENABLED") !== "false";
  }

  /** Arranca el sondeo periódico, salvo que esté desactivado por configuración. */
  onModuleInit(): void {
    if (!this.enabled) {
      this.logger.warn(
        "Outbox relay deshabilitado (OUTBOX_RELAY_ENABLED=false)"
      );
      return;
    }
    this.timer = setInterval(() => {
      this.poll().catch((err: Error) => {
        this.logger.error(
          `Error inesperado en poll del outbox: ${err?.message}`,
          err?.stack
        );
      });
    }, this.pollIntervalMs);
    this.logger.log(
      `Outbox relay iniciado (intervalo=${this.pollIntervalMs}ms, batch=${this.batchSize}, maxIntentos=${this.maxAttempts})`
    );
  }

  /**
   * Deja terminar el sondeo en curso antes de que se cierren la base y el
   * broker: cortarlo a medias deja eventos reclamados sin anotar, que se
   * publicarían dos veces. No espera más que ESPERA_MAXIMA_AL_PARAR_MS, para
   * caber en el margen que da Docker antes de matar el proceso.
   */
  async onModuleDestroy(): Promise<void> {
    this.deteniendo = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (!this.sondeoEnCurso) return;

    let plazo: ReturnType<typeof setTimeout> | undefined;
    const agotado = new Promise<"agotado">((resolver) => {
      plazo = setTimeout(() => resolver("agotado"), ESPERA_MAXIMA_AL_PARAR_MS);
    });
    const fin = await Promise.race([
      this.sondeoEnCurso.then(() => "terminado" as const),
      agotado,
    ]);
    clearTimeout(plazo);
    if (fin === "agotado") {
      this.logger.warn(
        "El sondeo del outbox no terminó a tiempo; lo que quede reclamado se reintenta al volver"
      );
    }
  }

  /**
   * Reclama lotes de eventos pendientes y los publica; encadena lotes mientras
   * salgan llenos, hasta el tope del sondeo. Un atasco grande se drena en
   * varios ciclos en vez de retener las conexiones en uno solo.
   */
  async poll(): Promise<void> {
    if (this.running || this.deteniendo) return;
    this.running = true;
    this.sondeoEnCurso = this.sondear().finally(() => {
      this.running = false;
      this.sondeoEnCurso = null;
    });
    return this.sondeoEnCurso;
  }

  private async sondear(): Promise<void> {
    await this.purgarSiToca();

    for (let lote = 0; lote < MAXIMO_LOTES_POR_SONDEO; lote++) {
      // Al parar se termina el lote que se tiene, pero no se reclama otro.
      if (this.deteniendo) return;
      const claimed = await this.claimBatch();
      if (claimed.length === 0) return;
      await this.publicarEnParalelo(claimed);
      if (claimed.length < this.batchSize) return;
    }

    this.logger.warn(
      `El sondeo agotó sus ${MAXIMO_LOTES_POR_SONDEO} lotes; el resto se publica en el siguiente ciclo`
    );
  }

  /**
   * Borra cada varios sondeos los mensajes ya publicados que superan la
   * retención, y los muertos que llevan el triple sin que nadie los mire.
   */
  private async purgarSiToca(): Promise<void> {
    if (this.sondeosDesdePurga++ < SONDEOS_ENTRE_PURGAS) return;
    this.sondeosDesdePurga = 0;

    const limite = new Date(Date.now() - this.retentionDays * MS_POR_DIA);
    try {
      const publicados = await borrarEnLotes(
        this.dataSource,
        `DELETE FROM outbox_messages WHERE id IN (
           SELECT id FROM outbox_messages
           WHERE status = 'PROCESSED' AND processed_at < $1 LIMIT $2
         )`,
        [limite]
      );
      const muertos = await borrarEnLotes(
        this.dataSource,
        `DELETE FROM outbox_messages WHERE id IN (
           SELECT id FROM outbox_messages
           WHERE status = 'DEAD' AND created_at < $1 LIMIT $2
         )`,
        [new Date(Date.now() - 3 * this.retentionDays * MS_POR_DIA)]
      );
      if (publicados || muertos) {
        this.logger.log(
          `Outbox: purgados ${publicados} mensajes publicados y ${muertos} muertos`
        );
      }
    } catch (error: unknown) {
      // La purga es mantenimiento: si falla, el relay debe seguir publicando.
      this.logger.warn(
        `No se pudo purgar el outbox: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  /**
   * Toma en exclusiva un lote de pendientes, les suma un intento y los aparta
   * durante `PLAZO_DE_RECLAMO_MS`. Solo entra el pendiente más antiguo de cada
   * agregado, así que los eventos de una misma entidad salen en orden aunque
   * el lote se publique en paralelo o uno de ellos tenga que reintentarse.
   */
  private async claimBatch(): Promise<OutboxMessageEntity[]> {
    return this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(OutboxMessageEntity);
      const ahora = new Date();
      const rows = await repo
        .createQueryBuilder("o")
        .where("o.status = :status", { status: OutboxStatus.PENDING })
        .andWhere("o.attempts < :max", { max: this.maxAttempts })
        // Los que fallaron esperan su turno; los que nunca fallaron no tienen.
        .andWhere("(o.nextAttemptAt IS NULL OR o.nextAttemptAt <= :ahora)", {
          ahora,
        })
        .andWhere(
          `NOT EXISTS (
            SELECT 1 FROM outbox_messages anterior
            WHERE anterior.aggregate_id = o.aggregate_id
              AND anterior.status = :status
              AND anterior.created_at < o.created_at
          )`
        )
        .orderBy("o.createdAt", "ASC")
        .take(this.batchSize)
        .setLock("pessimistic_write")
        .setOnLocked("skip_locked")
        .getMany();

      if (rows.length === 0) return [];

      // El plazo hace de reserva: otra instancia no vuelve a tomar el lote
      // mientras este se publica, y si el proceso muere a medias el lote
      // vuelve a estar disponible al vencer.
      const reservadoHasta = new Date(ahora.getTime() + PLAZO_DE_RECLAMO_MS);
      await repo
        .createQueryBuilder()
        .update(OutboxMessageEntity)
        .set({
          attempts: () => "attempts + 1",
          nextAttemptAt: reservadoHasta,
        })
        .whereInIds(rows.map((r) => r.id))
        .execute();
      for (const row of rows) {
        row.attempts += 1;
        row.nextAttemptAt = reservadoHasta;
      }
      return rows;
    });
  }

  /** Publica el lote en tramos, con varias publicaciones en vuelo a la vez. */
  private async publicarEnParalelo(
    mensajes: OutboxMessageEntity[]
  ): Promise<void> {
    const resultados: ResultadoDePublicacion[] = [];
    for (let i = 0; i < mensajes.length; i += this.concurrency) {
      const tramo = mensajes.slice(i, i + this.concurrency);
      resultados.push(
        ...(await Promise.all(
          tramo.map((mensaje) => this.publicarUno(mensaje))
        ))
      );
    }
    await this.anotarResultados(resultados);
  }

  /** Publica un evento y cuenta cómo fue, sin tocar todavía la base. */
  private async publicarUno(
    message: OutboxMessageEntity
  ): Promise<ResultadoDePublicacion> {
    try {
      // El id de la fila identifica el evento y se repite en cada reintento.
      await this.eventBus.emit(message.eventType, message.payload, {
        eventId: message.id,
        // La petición que escribió el evento; sin ella (un trabajo
        // programado), el agregado al menos agrupa sus eventos.
        correlationId: message.correlationId ?? message.aggregateId,
        // El momento del hecho es el de la escritura, no el de la publicación:
        // con el outbox atrasado, los consumidores fechan bien igual.
        timestamp: message.createdAt,
      });
      return { mensaje: message };
    } catch (error: unknown) {
      return {
        mensaje: message,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * Escribe el desenlace de todo el lote. Los mensajes se agrupan por el cambio
   * que reciben, así que el caso corriente —todos bien, o todos mal por lo
   * mismo— es un UPDATE y no uno por mensaje.
   */
  private async anotarResultados(
    resultados: ResultadoDePublicacion[]
  ): Promise<void> {
    const repo = this.dataSource.getRepository(OutboxMessageEntity);
    const ahora = new Date();
    const aBorrar: string[] = [];
    const grupos = new Map<
      string,
      { cambios: CambiosDeMensaje; ids: string[] }
    >();

    const agrupar = (cambios: CambiosDeMensaje, id: string): void => {
      const clave = JSON.stringify(cambios);
      const grupo = grupos.get(clave) ?? { cambios, ids: [] };
      grupo.ids.push(id);
      grupos.set(clave, grupo);
    };

    for (const { mensaje, error } of resultados) {
      if (error === undefined) {
        // Los que llevan un secreto se borran en vez de marcarse: entregado el
        // enlace, conservar la fila hasta la purga dejaría el secreto legible
        // en la base durante días, mucho más de lo que vive el propio enlace.
        if (EVENTOS_CON_SECRETO.includes(mensaje.eventType)) {
          aBorrar.push(mensaje.id);
          continue;
        }
        agrupar(
          {
            status: OutboxStatus.PROCESSED,
            processedAt: ahora,
            lastError: null,
          },
          mensaje.id
        );
        continue;
      }

      if (mensaje.attempts >= this.maxAttempts) {
        agrupar(
          {
            status: OutboxStatus.DEAD,
            lastError: error,
            // Un mensaje muerto se queda para que alguien lo mire, y el secreto
            // de uno que nunca llegó a entregarse no debe quedarse con él.
            ...(EVENTOS_CON_SECRETO.includes(mensaje.eventType)
              ? { payload: {} }
              : {}),
          },
          mensaje.id
        );
        this.logger.error(
          `Outbox message ${mensaje.id} marcado DEAD tras ${mensaje.attempts} intentos: ${error}`
        );
        continue;
      }

      const proximo = this.proximoIntento(mensaje.attempts, ahora);
      agrupar(
        {
          status: OutboxStatus.PENDING,
          lastError: error,
          nextAttemptAt: proximo,
        },
        mensaje.id
      );
      this.logger.warn(
        `Outbox message ${mensaje.id} falló (intento ${mensaje.attempts}/${this.maxAttempts}), se reintenta a las ${proximo.toISOString()}: ${error}`
      );
    }

    if (aBorrar.length > 0) {
      await repo.delete({ id: In(aBorrar) });
    }
    for (const { cambios, ids } of grupos.values()) {
      await repo.update({ id: In(ids) }, cambios);
    }
  }

  /**
   * Cuándo puede reintentarse un mensaje que acaba de fallar: la espera se
   * dobla en cada intento hasta el tope, para que una caída de la cola no
   * consuma los cinco intentos en unos segundos.
   */
  private proximoIntento(intentos: number, ahora: Date): Date {
    const espera = Math.min(
      RETRASO_BASE_MS * 2 ** Math.max(0, intentos - 1),
      RETRASO_MAXIMO_MS
    );
    return new Date(ahora.getTime() + espera);
  }

  private getNumberConfig(key: string, fallback: number): number {
    const raw = this.configService.get(key);
    if (raw === undefined || raw === null || raw === "") return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }
}

import {
  Entity,
  Column,
  Index,
  PrimaryColumn,
  CreateDateColumn,
  BeforeInsert,
} from "typeorm";
import { randomUUID } from "node:crypto";

/** Estado de un mensaje del outbox: pendiente, ya publicado o descartado tras agotar reintentos. */
export enum OutboxStatus {
  PENDING = "PENDING",
  PROCESSED = "PROCESSED",
  DEAD = "DEAD",
}

/**
 * Evento persistido a la espera de ser publicado en RabbitMQ (patrón Transactional
 * Outbox). Guarda el payload, el agregado de origen y el conteo de intentos.
 */
@Entity("outbox_messages")
// El nombre es explícito para que coincida con el de las migraciones. Sin él,
// TypeORM espera un `IDX_<hash>` y trata el índice de la migración como un
// objeto ajeno: lo borraría y lo recrearía en cuanto alguien sincronizase.
@Index("idx_outbox_messages_status_created_at", ["status", "createdAt"])
// El relay reclama por estado y por cuándo toca volver a intentarlo.
@Index("idx_outbox_messages_status_next_attempt", ["status", "nextAttemptAt"])
// Al reclamar se busca si el agregado tiene un pendiente anterior, para
// publicar sus eventos en orden.
@Index(
  "idx_outbox_messages_pendientes_por_agregado",
  ["aggregateId", "createdAt"],
  { where: `"status" = 'PENDING'` }
)
// La purga borra los publicados que superan la retención.
@Index("idx_outbox_messages_procesados", ["processedAt"], {
  where: `"status" = 'PROCESSED'`,
})
export class OutboxMessageEntity {
  @PrimaryColumn("uuid")
  id!: string;

  @Column({ type: "varchar", name: "aggregate_type", length: 100 })
  aggregateType!: string;

  @Column({ type: "varchar", name: "aggregate_id", length: 100 })
  aggregateId!: string;

  @Column({ type: "varchar", name: "event_type", length: 200 })
  eventType!: string;

  @Column({ type: "jsonb" })
  payload!: Record<string, unknown>;

  /**
   * Id de la petición que escribió el evento; viaja como `correlationId` para
   * seguir la traza hasta el consumidor. Vacío fuera de una petición.
   */
  @Column({
    type: "varchar",
    name: "correlation_id",
    length: 64,
    nullable: true,
  })
  correlationId!: string | null;

  @Column({ type: "enum", enum: OutboxStatus, default: OutboxStatus.PENDING })
  status!: OutboxStatus;

  @Column({ type: "int", default: 0 })
  attempts!: number;

  @Column({ type: "text", name: "last_error", nullable: true })
  lastError!: string | null;

  @CreateDateColumn({ type: "timestamptz", name: "created_at" })
  createdAt!: Date;

  @Column({ type: "timestamptz", name: "processed_at", nullable: true })
  processedAt!: Date | null;

  /**
   * Cuándo puede volver a intentarse tras un fallo. Vacío mientras no ha
   * fallado nunca: un evento recién escrito sale en el primer sondeo.
   */
  @Column({ type: "timestamptz", name: "next_attempt_at", nullable: true })
  nextAttemptAt!: Date | null;

  @BeforeInsert()
  generateId(): void {
    if (!this.id) {
      this.id = randomUUID();
    }
  }
}

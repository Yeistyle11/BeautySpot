import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Índices del bus de eventos: el que deja al relay del outbox publicar en
 * orden los eventos de cada agregado y el de la purga de los ya publicados.
 */
export class IndicesDelBus1700000000012 implements MigrationInterface {
  name = "IndicesDelBus1700000000012";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_outbox_messages_pendientes_por_agregado"
      ON "outbox_messages" ("aggregate_id", "created_at")
      WHERE "status" = 'PENDING'
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_outbox_messages_procesados"
      ON "outbox_messages" ("processed_at")
      WHERE "status" = 'PROCESSED'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_outbox_messages_procesados"`
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_outbox_messages_pendientes_por_agregado"`
    );
  }
}

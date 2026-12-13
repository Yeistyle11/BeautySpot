import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Índices del bus de eventos: el de la purga de las marcas de eventos
 * procesados.
 */
export class IndicesDelBus1700000000006 implements MigrationInterface {
  name = "IndicesDelBus1700000000006";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_processed_events_processed_at"
      ON "processed_events" ("processed_at")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_processed_events_processed_at"`
    );
  }
}

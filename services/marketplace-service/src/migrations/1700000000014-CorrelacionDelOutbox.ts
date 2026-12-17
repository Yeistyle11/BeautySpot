import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Identificador de la petición que escribió el evento, para que el relay lo
 * publique como `correlationId` y el consumidor siga la misma traza. Vacío en
 * los eventos escritos fuera de una petición (trabajos programados).
 */
export class CorrelacionDelOutbox1700000000014 implements MigrationInterface {
  name = "CorrelacionDelOutbox1700000000014";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "outbox_messages"
      ADD COLUMN IF NOT EXISTS "correlation_id" VARCHAR(64)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "outbox_messages" DROP COLUMN IF EXISTS "correlation_id"`
    );
  }
}

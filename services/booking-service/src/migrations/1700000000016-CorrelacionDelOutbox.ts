import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Añade al outbox el id de la petición que escribió el evento, que el relay
 * publica como `correlationId`.
 */
export class CorrelacionDelOutbox1700000000016 implements MigrationInterface {
  name = "CorrelacionDelOutbox1700000000016";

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

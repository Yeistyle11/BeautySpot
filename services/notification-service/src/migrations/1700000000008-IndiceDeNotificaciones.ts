import { MigrationInterface, QueryRunner } from "typeorm";

/** Índice por fecha de los avisos, que es por donde los recorre su purga. */
export class IndiceDeNotificaciones1700000000008 implements MigrationInterface {
  name = "IndiceDeNotificaciones1700000000008";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_notifications_creada"
      ON "notifications" ("created_at")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_notifications_creada"`);
  }
}

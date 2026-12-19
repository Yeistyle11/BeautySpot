import { MigrationInterface, QueryRunner } from "typeorm";

/** Índice por fecha de la auditoría, que es por donde la recorre su purga. */
export class IndiceDeAuditoria1700000000009 implements MigrationInterface {
  name = "IndiceDeAuditoria1700000000009";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_audit_logs_creado"
      ON "audit_logs" ("created_at")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_audit_logs_creado"`);
  }
}

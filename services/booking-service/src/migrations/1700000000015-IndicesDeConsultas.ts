import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Índices de las consultas que hoy recorren el historial entero: los contadores
 * de citas vencidas y de cada pestaña filtran por negocio y estado.
 */
export class IndicesDeConsultas1700000000015 implements MigrationInterface {
  name = "IndicesDeConsultas1700000000015";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_appointments_abiertas" ON "appointments" ("business_id", "date", "start_time")
        WHERE "status" IN ('PENDING', 'CONFIRMED')
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_appointments_negocio_estado" ON "appointments" ("business_id", "status")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_appointments_negocio_estado"`
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_appointments_abiertas"`);
  }
}

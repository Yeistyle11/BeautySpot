import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Un perfil por profesional y negocio, que es lo que los eventos de core
 * mantienen. Antes de crear el índice se conserva el más antiguo de los que
 * hubiera: lo que el negocio configuró lo hizo sobre ese.
 */
export class PerfilUnicoPorProfesional1700000000013 implements MigrationInterface {
  name = "PerfilUnicoPorProfesional1700000000013";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM "professional_profiles" p
      USING "professional_profiles" anterior
      WHERE p."business_id" = anterior."business_id"
        AND p."professional_id" = anterior."professional_id"
        AND (anterior."created_at", anterior."id") < (p."created_at", p."id")
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_professional_profiles_profesional"
      ON "professional_profiles" ("business_id", "professional_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "uq_professional_profiles_profesional"`
    );
  }
}

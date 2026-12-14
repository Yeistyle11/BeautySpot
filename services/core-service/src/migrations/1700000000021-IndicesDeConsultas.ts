import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Índices de las claves foráneas por sede, categoría y servicio, que se usan
 * para filtrar y al borrar.
 */
export class IndicesDeConsultas1700000000021 implements MigrationInterface {
  name = "IndicesDeConsultas1700000000021";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_professionals_sede" ON "professionals" ("branch_id")
        WHERE "branch_id" IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_professionals_categoria" ON "professionals" ("category_id")
        WHERE "category_id" IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_services_categoria" ON "services" ("category_id")
        WHERE "category_id" IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_professional_services_servicio" ON "professional_services" ("service_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_professional_services_servicio"`
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_services_categoria"`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_professionals_categoria"`
    );
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_professionals_sede"`);
  }
}

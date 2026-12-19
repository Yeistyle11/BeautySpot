import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Los enlaces de reseteo y de verificación se buscan y se invalidan por usuario,
 * y borrar un usuario recorre las dos tablas por su clave foránea.
 */
export class IndicesDeConsultas1700000000006 implements MigrationInterface {
  name = "IndicesDeConsultas1700000000006";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_password_resets_usuario" ON "password_resets" ("user_id")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_email_verifications_usuario" ON "email_verifications" ("user_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_email_verifications_usuario"`
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "idx_password_resets_usuario"`
    );
  }
}

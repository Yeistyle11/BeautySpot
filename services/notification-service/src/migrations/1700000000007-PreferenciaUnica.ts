import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Una preferencia por usuario, negocio, tipo y canal. Antes de crear el índice
 * único se quedan solo con la última escrita de cada grupo repetido: es la que
 * el usuario eligió por última vez.
 */
export class PreferenciaUnica1700000000007 implements MigrationInterface {
  name = "PreferenciaUnica1700000000007";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DELETE FROM "notification_preferences" p
      USING (
        SELECT "id",
               ROW_NUMBER() OVER (
                 PARTITION BY "business_id", "user_id", "type", "channel"
                 ORDER BY "updated_at" DESC, "id" DESC
               ) AS orden
          FROM "notification_preferences"
      ) repetidas
      WHERE p."id" = repetidas."id" AND repetidas.orden > 1
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_notification_preferences"
      ON "notification_preferences" ("business_id", "user_id", "type", "channel")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "uq_notification_preferences"`
    );
  }
}

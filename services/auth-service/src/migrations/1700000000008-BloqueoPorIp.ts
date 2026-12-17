import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Los fallos de contraseña se cuentan por cuenta e IP, en
 * `bloqueos_de_acceso`; los de `users` quedan como tope de la cuenta entera.
 * `ultimo_aviso_de_bloqueo` espacia los correos que avisan al titular.
 */
export class BloqueoPorIp1700000000008 implements MigrationInterface {
  name = "BloqueoPorIp1700000000008";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "bloqueos_de_acceso" (
        "user_id" uuid NOT NULL,
        "ip" character varying(64) NOT NULL,
        "fallos" integer NOT NULL DEFAULT 0,
        "bloqueos" integer NOT NULL DEFAULT 0,
        "bloqueado_hasta" timestamptz,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "CHK_bloqueos_de_acceso_contadores" CHECK ("fallos" >= 0 AND "bloqueos" >= 0),
        CONSTRAINT "PK_9f6853c7a6db3a897afab61aef1" PRIMARY KEY ("user_id", "ip")
      )
    `);
    await queryRunner.query(`
      ALTER TABLE "bloqueos_de_acceso" DROP CONSTRAINT IF EXISTS "FK_8b62b01d9de08e38533e9ccafda"
    `);
    await queryRunner.query(`
      ALTER TABLE "bloqueos_de_acceso" ADD CONSTRAINT "FK_8b62b01d9de08e38533e9ccafda"
      FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE
    `);
    await queryRunner.query(`
      ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "ultimo_aviso_de_bloqueo" timestamptz
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "users" DROP COLUMN IF EXISTS "ultimo_aviso_de_bloqueo"`
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "bloqueos_de_acceso"`);
  }
}

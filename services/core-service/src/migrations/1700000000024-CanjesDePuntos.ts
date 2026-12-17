import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Canjes de puntos con estado: cada cobro que gasta puntos deja una fila por
 * su intento (`solicitud_id`). Reservar dos veces el mismo intento descuenta
 * una sola, y un canje que se queda reservado sin cobro lo devuelve el barrido.
 */
export class CanjesDePuntos1700000000024 implements MigrationInterface {
  name = "CanjesDePuntos1700000000024";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "canjes_de_puntos" (
        "id" uuid NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "business_id" uuid NOT NULL,
        "client_id" uuid NOT NULL,
        "solicitud_id" uuid NOT NULL,
        "puntos" integer NOT NULL,
        "estado" character varying(20) NOT NULL DEFAULT 'RESERVADO',
        CONSTRAINT "PK_5794d4b814de5eebb608e7cfb82" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_canjes_de_puntos_estado"
          CHECK ("estado" IN ('RESERVADO', 'CONFIRMADO', 'DEVUELTO'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_71b0f952c8eef25d5e97c1b2fc"
      ON "canjes_de_puntos" ("business_id")
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_canjes_de_puntos_solicitud"
      ON "canjes_de_puntos" ("business_id", "solicitud_id")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_canjes_de_puntos_reservados"
      ON "canjes_de_puntos" ("created_at") WHERE "estado" = 'RESERVADO'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "canjes_de_puntos"`);
  }
}

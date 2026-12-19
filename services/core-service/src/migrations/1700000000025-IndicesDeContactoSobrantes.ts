import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Quita los índices simples de (negocio, correo) y (negocio, teléfono): los
 * únicos parciales de esas mismas columnas sirven la búsqueda de un contacto,
 * que nunca se hace por el nulo ni por la cadena vacía.
 */
export class IndicesDeContactoSobrantes1700000000025 implements MigrationInterface {
  name = "IndicesDeContactoSobrantes1700000000025";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_2055073fb3bb43b322f7a1a534"`
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "IDX_894e0211c8c1922ee5af79c957"`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_2055073fb3bb43b322f7a1a534"
      ON "clients" ("business_id", "phone")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_894e0211c8c1922ee5af79c957"
      ON "clients" ("business_id", "email")
    `);
  }
}

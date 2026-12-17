import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * El saldo de puntos de un cliente nunca baja de cero: el canje lo descuenta con una sentencia condicionada, y la base lo garantiza también.
 *
 * Antes de crearlo cuenta las filas que ya lo incumplen y, si hay alguna, se
 * detiene: corregir a ciegas dinero, puntos o valoraciones no es cosa de una
 * migración. Quien despliega las revisa y vuelve a lanzarla.
 */
export class PuntosNoNegativos1700000000023 implements MigrationInterface {
  name = "PuntosNoNegativos1700000000023";

  public async up(queryRunner: QueryRunner): Promise<void> {
    const [{ total }] = (await queryRunner.query(
      `SELECT COUNT(*)::int AS total FROM "clients" WHERE NOT ("loyalty_points" >= 0)`
    )) as { total: number }[];
    if (total > 0) {
      throw new Error(
        `clients: ${total} fila(s) incumplen CHK_clients_loyalty_points ("loyalty_points" >= 0). Corrígelas antes de migrar.`
      );
    }

    await queryRunner.query(`
      ALTER TABLE "clients" ADD CONSTRAINT "CHK_clients_loyalty_points" CHECK ("loyalty_points" >= 0)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "clients" DROP CONSTRAINT IF EXISTS "CHK_clients_loyalty_points"`
    );
  }
}

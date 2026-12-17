import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Saldo de puntos de un cliente no negativo. Se detiene si alguna fila ya lo
 * incumple.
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

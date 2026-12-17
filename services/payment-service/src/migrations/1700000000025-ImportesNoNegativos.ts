import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Un cobro no puede tener importe ni propina negativos: la devolución va aparte, en `refund_amount`.
 *
 * Antes de crearlo cuenta las filas que ya lo incumplen y, si hay alguna, se
 * detiene: corregir a ciegas dinero, puntos o valoraciones no es cosa de una
 * migración. Quien despliega las revisa y vuelve a lanzarla.
 */
export class ImportesNoNegativos1700000000025 implements MigrationInterface {
  name = "ImportesNoNegativos1700000000025";

  public async up(queryRunner: QueryRunner): Promise<void> {
    const [{ total }] = (await queryRunner.query(
      `SELECT COUNT(*)::int AS total FROM "payments" WHERE NOT ("amount" >= 0 AND "propina" >= 0)`
    )) as { total: number }[];
    if (total > 0) {
      throw new Error(
        `payments: ${total} fila(s) incumplen CHK_payments_importes ("amount" >= 0 AND "propina" >= 0). Corrígelas antes de migrar.`
      );
    }

    await queryRunner.query(`
      ALTER TABLE "payments" ADD CONSTRAINT "CHK_payments_importes" CHECK ("amount" >= 0 AND "propina" >= 0)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "CHK_payments_importes"`
    );
  }
}

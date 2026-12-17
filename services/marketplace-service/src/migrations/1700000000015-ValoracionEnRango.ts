import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * La valoración de una reseña va de 1 a 5, como la pide el formulario: la nota media del negocio sale de ella.
 *
 * Antes de crearlo cuenta las filas que ya lo incumplen y, si hay alguna, se
 * detiene: corregir a ciegas dinero, puntos o valoraciones no es cosa de una
 * migración. Quien despliega las revisa y vuelve a lanzarla.
 */
export class ValoracionEnRango1700000000015 implements MigrationInterface {
  name = "ValoracionEnRango1700000000015";

  public async up(queryRunner: QueryRunner): Promise<void> {
    const [{ total }] = (await queryRunner.query(
      `SELECT COUNT(*)::int AS total FROM "reviews" WHERE NOT ("rating" BETWEEN 1 AND 5)`
    )) as { total: number }[];
    if (total > 0) {
      throw new Error(
        `reviews: ${total} fila(s) incumplen CHK_reviews_rating ("rating" BETWEEN 1 AND 5). Corrígelas antes de migrar.`
      );
    }

    await queryRunner.query(`
      ALTER TABLE "reviews" ADD CONSTRAINT "CHK_reviews_rating" CHECK ("rating" BETWEEN 1 AND 5)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "reviews" DROP CONSTRAINT IF EXISTS "CHK_reviews_rating"`
    );
  }
}

import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Valoración de una reseña entre 1 y 5. Se detiene si alguna fila ya lo
 * incumple.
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

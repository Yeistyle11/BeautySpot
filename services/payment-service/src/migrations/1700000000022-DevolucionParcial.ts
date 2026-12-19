import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Estado PARTIALLY_REFUNDED: el cobro del que se devolvió una parte sigue vivo
 * por el resto. Entra en el catálogo de estados y en el índice que impide
 * cobrar dos veces la misma cita. Se detiene si alguna cita quedaría con dos
 * cobros vivos.
 */
export class DevolucionParcial1700000000022 implements MigrationInterface {
  name = "DevolucionParcial1700000000022";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "CHK_payments_status"
    `);
    await queryRunner.query(`
      ALTER TABLE "payments" ADD CONSTRAINT "CHK_payments_status"
        CHECK ("status" IN ('PENDING', 'COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'CANCELLED'))
    `);

    // Hasta ahora una devolución parcial dejaba el cobro REFUNDED.
    await queryRunner.query(`
      UPDATE "payments" SET "status" = 'PARTIALLY_REFUNDED'
      WHERE "status" = 'REFUNDED' AND "refund_amount" < "amount"
    `);

    // Una cita devuelta en parte pudo cobrarse otra vez mientras su cobro
    // figuraba REFUNDED; con los dos vivos el índice no se puede crear, y qué
    // cobro sobra lo decide una persona, no la migración.
    const repetidas = (await queryRunner.query(`
      SELECT "business_id", "appointment_id", COUNT(*)::int AS cobros
        FROM "payments"
       WHERE "appointment_id" IS NOT NULL
         AND status IN ('PENDING', 'COMPLETED', 'PARTIALLY_REFUNDED')
       GROUP BY "business_id", "appointment_id"
      HAVING COUNT(*) > 1
    `)) as { business_id: string; appointment_id: string; cobros: number }[];
    if (repetidas.length > 0) {
      const citas = repetidas
        .slice(0, 10)
        .map((r) => `${r.appointment_id} (${r.cobros} cobros)`)
        .join(", ");
      throw new Error(
        `payments: ${repetidas.length} cita(s) quedarían con más de un cobro vivo e impiden crear uq_payments_cita_viva: ${citas}. Anula o devuelve el cobro que sobra antes de migrar.`
      );
    }

    await queryRunner.query(`DROP INDEX IF EXISTS "uq_payments_cita_viva"`);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_payments_cita_viva"
        ON "payments" ("business_id", "appointment_id")
        WHERE "appointment_id" IS NOT NULL
          AND status IN ('PENDING', 'COMPLETED', 'PARTIALLY_REFUNDED')
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "uq_payments_cita_viva"`);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "uq_payments_cita_viva"
        ON "payments" ("business_id", "appointment_id")
        WHERE "appointment_id" IS NOT NULL
          AND status IN ('PENDING', 'COMPLETED')
    `);
    await queryRunner.query(`
      UPDATE "payments" SET "status" = 'REFUNDED'
      WHERE "status" = 'PARTIALLY_REFUNDED'
    `);
    await queryRunner.query(`
      ALTER TABLE "payments" DROP CONSTRAINT IF EXISTS "CHK_payments_status"
    `);
    await queryRunner.query(`
      ALTER TABLE "payments" ADD CONSTRAINT "CHK_payments_status"
        CHECK ("status" IN ('PENDING', 'COMPLETED', 'REFUNDED', 'CANCELLED'))
    `);
  }
}

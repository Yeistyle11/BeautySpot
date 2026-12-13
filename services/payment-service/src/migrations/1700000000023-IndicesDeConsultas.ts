import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Índices de búsquedas por columnas que no tenían: los movimientos de caja de
 * un cobro (nombres en el cierre, devoluciones) y los cobros y facturas de un
 * cliente (su historial, fusionar fichas).
 */
export class IndicesDeConsultas1700000000023 implements MigrationInterface {
  name = "IndicesDeConsultas1700000000023";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_cash_movements_cobro" ON "cash_movements" ("payment_id")
        WHERE "payment_id" IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_payments_cliente" ON "payments" ("client_id")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_invoices_cliente" ON "invoices" ("client_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_invoices_cliente"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_payments_cliente"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_cash_movements_cobro"`);
  }
}

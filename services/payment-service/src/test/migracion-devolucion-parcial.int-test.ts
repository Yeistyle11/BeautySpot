import { randomUUID } from "crypto";
import { join } from "path";
import { DataSource } from "typeorm";
import {
  createMigrationDataSourceOptions,
  insertarFila,
} from "@beautyspot/database";
import { entities } from "../orm-entities";
import { DevolucionParcial1700000000022 } from "../migrations/1700000000022-DevolucionParcial";

/**
 * La migración del estado PARTIALLY_REFUNDED se detiene, sin dejar nada a
 * medias, si una cita quedaría con dos cobros vivos (`npm run test:int`).
 */
describe("Integración: migración DevolucionParcial ante cobros repetidos", () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    dataSource = new DataSource({
      ...createMigrationDataSourceOptions(
        entities,
        join(__dirname, "..", "migrations")
      ),
      logging: false,
    });
    await dataSource.initialize();
    await dataSource.query("DROP SCHEMA public CASCADE");
    await dataSource.query("CREATE SCHEMA public");
    await dataSource.runMigrations();
  }, 60000);

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  it("se detiene y nombra la cita en vez de fallar al crear el índice", async () => {
    const negocio = randomUUID();
    const cita = randomUUID();
    const queryRunner = dataSource.createQueryRunner();
    await queryRunner.startTransaction();
    try {
      // El estado de antes de la migración: sin el índice ampliado.
      await queryRunner.query(`DROP INDEX "uq_payments_cita_viva"`);
      const cobro = async (valores: Record<string, unknown>) => {
        // Dentro de la transacción de la prueba; insertarFila solo usa query().
        const enLaTransaccion = queryRunner.manager as unknown as DataSource;
        const error = await insertarFila(enLaTransaccion, "payments", {
          id: randomUUID(),
          business_id: negocio,
          appointment_id: cita,
          amount: 50000,
          method: "CASH",
          ...valores,
        });
        if (error) throw new Error(JSON.stringify(error));
      };
      // Devuelto en parte (REFUNDED en el esquema sin migrar) y vuelto a cobrar.
      await cobro({ status: "REFUNDED", refund_amount: 20000 });
      await cobro({ status: "COMPLETED", refund_amount: 0 });

      await expect(
        new DevolucionParcial1700000000022().up(queryRunner)
      ).rejects.toThrow(new RegExp(`${cita} \\(2 cobros\\)`));
    } finally {
      await queryRunner.rollbackTransaction();
      await queryRunner.release();
    }
  });
});

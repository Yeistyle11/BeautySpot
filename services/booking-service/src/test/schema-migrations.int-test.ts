import { DataSource } from "typeorm";
import { join } from "path";
import { randomUUID } from "crypto";
import {
  createMigrationDataSourceOptions,
  insertarFila,
  VIOLA_CHECK,
} from "@beautyspot/database";
import { entities } from "../orm-entities";

/**
 * Comprueba contra Postgres real que las migraciones reproducen el esquema que
 * TypeORM deduce de las entidades: `createSchemaBuilder().log()` no deja ninguna
 * sentencia pendiente. Requiere la infraestructura levantada (`npm run test:int`).
 */
describe("Integración: las migraciones reproducen el esquema de las entidades", () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    dataSource = new DataSource({
      ...createMigrationDataSourceOptions(
        entities,
        join(__dirname, "..", "migrations")
      ),
      // El log de queries de TypeORM ahogaría la salida del test.
      logging: false,
    });
    await dataSource.initialize();

    // Base en blanco: las migraciones tienen que ser capaces de levantar el
    // esquema entero por sí solas, no de completar lo que dejó otro fichero de
    // test (todos comparten la misma base).
    await dataSource.query("DROP SCHEMA public CASCADE");
    await dataSource.query("CREATE SCHEMA public");

    await dataSource.runMigrations();
  }, 60000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.destroy();
    }
  });

  it("no deja ningún cambio pendiente frente a las entidades", async () => {
    const pendiente = await dataSource.driver.createSchemaBuilder().log();

    expect(pendiente.upQueries.map((q) => q.query)).toEqual([]);
  });

  // Sobre el esquema de las migraciones, que es el de producción: el
  // comparador de arriba no ve predicados de índices parciales ni CHECK.
  describe("invariantes del negocio", () => {
    const fila = (tabla: string, valores: Record<string, unknown>) =>
      insertarFila(dataSource, tabla, valores);

    it("el motivo de cancelación, solo del catálogo", async () => {
      expect(
        await fila("appointments", {
          business_id: randomUUID(),
          cancel_reason_type: "ME_ABURRI",
        })
      ).toMatchObject({
        code: VIOLA_CHECK,
        constraint: "CHK_appointments_cancel_reason_type",
      });
    });
  });
});

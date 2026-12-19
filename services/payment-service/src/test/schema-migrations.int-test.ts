import { DataSource } from "typeorm";
import { join } from "path";
import { randomUUID } from "crypto";
import {
  createMigrationDataSourceOptions,
  insertarFila,
  VIOLA_CHECK,
  VIOLA_UNICIDAD,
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

    it("una sola caja abierta por negocio, y otra tras cerrarla", async () => {
      const negocio = randomUUID();
      const caja = { business_id: negocio, branch_id: null };

      expect(await fila("cash_sessions", caja)).toBeNull();
      expect(await fila("cash_sessions", caja)).toMatchObject({
        code: VIOLA_UNICIDAD,
        constraint: "uq_cash_sessions_open_per_business",
      });
      expect(
        await fila("cash_sessions", { ...caja, closed_at: new Date() })
      ).toBeNull();
    });

    it("una caja abierta por sede, y cada sede la suya", async () => {
      const negocio = randomUUID();
      const sede = randomUUID();

      expect(
        await fila("cash_sessions", { business_id: negocio, branch_id: sede })
      ).toBeNull();
      expect(
        await fila("cash_sessions", { business_id: negocio, branch_id: sede })
      ).toMatchObject({
        code: VIOLA_UNICIDAD,
        constraint: "uq_cash_sessions_open_per_branch",
      });
      expect(
        await fila("cash_sessions", {
          business_id: negocio,
          branch_id: randomUUID(),
        })
      ).toBeNull();
    });

    it("un solo cobro vivo por cita; uno devuelto no cuenta", async () => {
      const negocio = randomUUID();
      const cita = randomUUID();
      const cobro = (status: string) =>
        fila("payments", {
          business_id: negocio,
          appointment_id: cita,
          status,
          method: "CASH",
        });

      expect(await cobro("REFUNDED")).toBeNull();
      expect(await cobro("COMPLETED")).toBeNull();
      expect(await cobro("PENDING")).toMatchObject({
        code: VIOLA_UNICIDAD,
        constraint: "uq_payments_cita_viva",
      });
    });

    it("una solicitud de cobro no se registra dos veces", async () => {
      const cobro = {
        business_id: randomUUID(),
        solicitud_id: randomUUID(),
        status: "COMPLETED",
        method: "CASH",
      };

      expect(await fila("payments", cobro)).toBeNull();
      expect(await fila("payments", cobro)).toMatchObject({
        code: VIOLA_UNICIDAD,
        constraint: "uq_payments_solicitud",
      });
    });

    it("ni importe ni propina negativos", async () => {
      const base = {
        business_id: randomUUID(),
        method: "CASH",
        status: "COMPLETED",
      };

      expect(await fila("payments", { ...base, amount: -1 })).toMatchObject({
        code: VIOLA_CHECK,
        constraint: "CHK_payments_importes",
      });
      expect(
        await fila("payments", { ...base, amount: 10, propina: -1 })
      ).toMatchObject({
        code: VIOLA_CHECK,
        constraint: "CHK_payments_importes",
      });
      expect(await fila("payments", { ...base, amount: 0 })).toBeNull();
    });

    it("estado y medio de pago, solo del catálogo", async () => {
      const base = { business_id: randomUUID(), method: "CASH" };

      expect(
        await fila("payments", { ...base, status: "APROBADO" })
      ).toMatchObject({ code: VIOLA_CHECK, constraint: "CHK_payments_status" });
      expect(
        await fila("payments", {
          ...base,
          status: "COMPLETED",
          method: "BITCOIN",
        })
      ).toMatchObject({ code: VIOLA_CHECK, constraint: "CHK_payments_method" });
    });

    it("una factura viva por cobro; anulada, se puede emitir otra", async () => {
      const negocio = randomUUID();
      const cobro = randomUUID();
      const factura = (status: string) =>
        fila("invoices", {
          business_id: negocio,
          payment_id: cobro,
          number: `F-${randomUUID()}`,
          status,
        });

      expect(await factura("CANCELLED")).toBeNull();
      expect(await factura("SENT")).toBeNull();
      expect(await factura("SENT")).toMatchObject({
        code: VIOLA_UNICIDAD,
        constraint: "uq_invoices_cobro",
      });
      expect(await factura("PAGADA")).toMatchObject({
        code: VIOLA_CHECK,
        constraint: "CHK_invoices_status",
      });
    });

    it("tipo y medio de un movimiento de caja, solo del catálogo", async () => {
      expect(
        await fila("cash_movements", { type: "PRESTAMO", method: "CASH" })
      ).toMatchObject({
        code: VIOLA_CHECK,
        constraint: "CHK_cash_movements_type",
      });
    });
  });
});

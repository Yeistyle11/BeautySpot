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

    /** Negocio real: clientes y servicios lo referencian por clave foránea. */
    const nuevoNegocio = async () => {
      const id = randomUUID();
      expect(await fila("businesses", { id })).toBeNull();
      return id;
    };

    it("un correo y un teléfono por negocio; vacíos no cuentan", async () => {
      const negocio = await nuevoNegocio();
      const cliente = (v: Record<string, unknown>) =>
        fila("clients", { business_id: negocio, ...v });

      expect(await cliente({ email: "ana@correo.local" })).toBeNull();
      expect(await cliente({ email: "ana@correo.local" })).toMatchObject({
        code: VIOLA_UNICIDAD,
        constraint: "uq_clients_email_por_negocio",
      });
      expect(await cliente({ phone: "+573001112233" })).toBeNull();
      expect(await cliente({ phone: "+573001112233" })).toMatchObject({
        code: VIOLA_UNICIDAD,
        constraint: "uq_clients_telefono_por_negocio",
      });
      // Sin contacto puede haber cuantas fichas haga falta.
      expect(await cliente({ email: "", phone: "" })).toBeNull();
      expect(await cliente({ email: "", phone: "" })).toBeNull();
      // Y otro negocio tiene su propia cartera.
      expect(
        await fila("clients", {
          business_id: await nuevoNegocio(),
          email: "ana@correo.local",
        })
      ).toBeNull();
    });

    it("el tiempo de procesado va completo y cabe en el servicio", async () => {
      const negocio = await nuevoNegocio();
      const servicio = (v: Record<string, unknown>) =>
        fila("services", { business_id: negocio, duration: 60, ...v });

      expect(
        await servicio({ procesado_desde: 10, procesado_minutos: 30 })
      ).toBeNull();
      expect(await servicio({ procesado_desde: 10 })).toMatchObject({
        code: VIOLA_CHECK,
        constraint: "CHK_procesado_pareja",
      });
      expect(
        await servicio({ procesado_desde: 40, procesado_minutos: 30 })
      ).toMatchObject({ code: VIOLA_CHECK, constraint: "CHK_procesado_cabe" });
    });

    it("el saldo de puntos no baja de cero", async () => {
      const negocio = await nuevoNegocio();

      expect(
        await fila("clients", { business_id: negocio, loyalty_points: -1 })
      ).toMatchObject({
        code: VIOLA_CHECK,
        constraint: "CHK_clients_loyalty_points",
      });
      expect(
        await fila("clients", { business_id: negocio, loyalty_points: 0 })
      ).toBeNull();
    });

    it("el tipo de un campo de ficha, solo del catálogo", async () => {
      expect(
        await fila("campos_de_ficha", {
          business_id: await nuevoNegocio(),
          tipo: "color",
        })
      ).toMatchObject({
        code: VIOLA_CHECK,
        constraint: "CHK_campos_de_ficha_tipo",
      });
    });
  });
});

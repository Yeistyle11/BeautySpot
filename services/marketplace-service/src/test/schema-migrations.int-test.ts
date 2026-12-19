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

    it("una reseña por cita", async () => {
      const cita = randomUUID();
      const resena = () =>
        fila("reviews", {
          business_id: randomUUID(),
          appointment_id: cita,
          status: "PUBLICADA",
        });

      expect(await resena()).toBeNull();
      expect(await resena()).toMatchObject({
        code: VIOLA_UNICIDAD,
        constraint: "idx_reviews_cita",
      });
    });

    it("estado de reseña y motivo de denuncia, solo del catálogo", async () => {
      expect(
        await fila("reviews", { business_id: randomUUID(), status: "BORRADA" })
      ).toMatchObject({ code: VIOLA_CHECK, constraint: "CHK_reviews_status" });
      expect(
        await fila("review_reports", { reason: "NO_ME_GUSTA" })
      ).toMatchObject({
        code: VIOLA_CHECK,
        constraint: "CHK_review_reports_reason",
      });
    });

    it("la valoración va de 1 a 5", async () => {
      const resena = (rating: number) =>
        fila("reviews", { business_id: randomUUID(), rating });

      expect(await resena(0)).toMatchObject({
        code: VIOLA_CHECK,
        constraint: "CHK_reviews_rating",
      });
      expect(await resena(6)).toMatchObject({
        code: VIOLA_CHECK,
        constraint: "CHK_reviews_rating",
      });
      expect(await resena(5)).toBeNull();
    });

    it("un perfil por negocio y uno por profesional", async () => {
      const negocio = randomUUID();
      expect(
        await fila("business_profiles", { business_id: negocio })
      ).toBeNull();
      expect(
        await fila("business_profiles", { business_id: negocio })
      ).toMatchObject({
        code: VIOLA_UNICIDAD,
        constraint: "uq_business_profiles_negocio",
      });

      const profesional = {
        business_id: negocio,
        professional_id: randomUUID(),
      };
      expect(await fila("professional_profiles", profesional)).toBeNull();
      expect(await fila("professional_profiles", profesional)).toMatchObject({
        code: VIOLA_UNICIDAD,
        constraint: "uq_professional_profiles_profesional",
      });
    });
  });
});

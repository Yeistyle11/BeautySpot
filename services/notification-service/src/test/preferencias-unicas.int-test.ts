import { randomUUID } from "crypto";
import { join } from "path";
import { DataSource } from "typeorm";
import { createMigrationDataSourceOptions } from "@beautyspot/database";
import { entities } from "../orm-entities";
import { NotificationPreferenceEntity } from "../modules/notification-preferences/notification-preference.entity";
import { NotificationPreferencesService } from "../modules/notification-preferences/notification-preferences.service";
import { PreferenciaUnica1700000000007 } from "../migrations/1700000000007-PreferenciaUnica";

const NEGOCIO = randomUUID();
const USUARIO = randomUUID();
const PREFERENCIA = {
  businessId: NEGOCIO,
  userId: USUARIO,
  type: "APPOINTMENT_REMINDER",
  channel: "EMAIL",
};

/**
 * Una preferencia por usuario, negocio, tipo y canal contra Postgres real, con
 * el esquema de las migraciones (`npm run test:int`).
 */
describe("Integración: preferencias de notificación sin duplicados", () => {
  let dataSource: DataSource;
  let preferencias: NotificationPreferencesService;

  const cuantas = () =>
    dataSource
      .getRepository(NotificationPreferenceEntity)
      .countBy({ businessId: NEGOCIO, userId: USUARIO });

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

    preferencias = new NotificationPreferencesService(
      dataSource.getRepository(NotificationPreferenceEntity)
    );
  }, 60000);

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  beforeEach(async () => {
    await dataSource.query('TRUNCATE TABLE "notification_preferences"');
  });

  it("dos guardados simultáneos dejan una fila, con el último valor", async () => {
    await Promise.all([
      preferencias.upsert({ ...PREFERENCIA, enabled: false }),
      preferencias.upsert({ ...PREFERENCIA, enabled: false }),
    ]);
    const final = await preferencias.upsert({ ...PREFERENCIA, enabled: true });

    expect(await cuantas()).toBe(1);
    expect(final.enabled).toBe(true);
    expect(
      await preferencias.isNotificationEnabled(
        USUARIO,
        NEGOCIO,
        PREFERENCIA.type,
        PREFERENCIA.channel
      )
    ).toBe(true);
  });

  it("la migración deja la última escrita de cada grupo repetido", async () => {
    const migracion = new PreferenciaUnica1700000000007();
    const queryRunner = dataSource.createQueryRunner();
    try {
      await migracion.down(queryRunner);
      const insertar = (enabled: boolean, updatedAt: string) =>
        queryRunner.query(
          `INSERT INTO "notification_preferences"
             ("id", "business_id", "user_id", "type", "channel", "enabled", "updated_at")
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            randomUUID(),
            NEGOCIO,
            USUARIO,
            PREFERENCIA.type,
            PREFERENCIA.channel,
            enabled,
            updatedAt,
          ]
        );
      await insertar(true, "2026-12-01T10:00:00Z");
      await insertar(false, "2026-12-02T10:00:00Z");

      await migracion.up(queryRunner);
    } finally {
      await queryRunner.release();
    }

    expect(await cuantas()).toBe(1);
    expect(
      await preferencias.isNotificationEnabled(
        USUARIO,
        NEGOCIO,
        PREFERENCIA.type,
        PREFERENCIA.channel
      )
    ).toBe(false);
  });
});

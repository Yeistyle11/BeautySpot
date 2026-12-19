import { randomUUID } from "crypto";
import { join } from "path";
import { DataSource } from "typeorm";
import { createMigrationDataSourceOptions } from "@beautyspot/database";
import { entities } from "../orm-entities";
import { PurgaDeNotificacionesWorker } from "../modules/notifications/purga-de-notificaciones.worker";

/**
 * La retención de los avisos contra Postgres real, con el esquema de las
 * migraciones (`npm run test:int`).
 */
describe("Integración: purga de notificaciones", () => {
  let dataSource: DataSource;
  let worker: PurgaDeNotificacionesWorker;

  const haceDias = (dias: number) =>
    new Date(Date.now() - dias * 24 * 60 * 60 * 1000);

  const aviso = (titulo: string, read: boolean, creado: Date) =>
    dataSource.query(
      `INSERT INTO "notifications"
         ("id", "business_id", "user_id", "type", "channel", "title",
          "message", "read", "created_at", "updated_at")
       VALUES ($1, $2, $3, 'APPOINTMENT_REMINDER', 'IN_APP', $4, '', $5, $6, $6)`,
      [randomUUID(), randomUUID(), randomUUID(), titulo, read, creado]
    );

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

    worker = new PurgaDeNotificacionesWorker(dataSource, {
      get: () => undefined,
    } as never);
  }, 60000);

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  it("borra las leídas de más de 90 días y cualquiera de más de un año", async () => {
    await aviso("leída vieja", true, haceDias(91));
    await aviso("leída reciente", true, haceDias(60));
    await aviso("sin leer de hace meses", false, haceDias(200));
    await aviso("sin leer de hace más de un año", false, haceDias(366));

    const borradas = await worker.purgar();

    expect(borradas).toBe(2);
    const quedan = (
      (await dataSource.query(
        `SELECT "title" FROM "notifications" ORDER BY "title"`
      )) as { title: string }[]
    ).map((r) => r.title);
    expect(quedan).toEqual(["leída reciente", "sin leer de hace meses"]);
  });
});

import { randomUUID } from "crypto";
import { DataSource } from "typeorm";
import { insertarFila } from "@beautyspot/database";
import { entities } from "../orm-entities";
import { PurgaDeCaducadosWorker } from "../modules/auth/purga-de-caducados.worker";

const DIA = 24 * 60 * 60 * 1000;
const haceDias = (dias: number) => new Date(Date.now() - dias * DIA);

/**
 * La purga de auth contra Postgres real: borra lo caducado y lo inactivo, y
 * deja lo que aún sirve (`npm run test:int`).
 */
describe("Integración: purga de enlaces caducados y bloqueos inactivos", () => {
  let dataSource: DataSource;
  let worker: PurgaDeCaducadosWorker;
  let usuario: string;

  const fila = async (tabla: string, valores: Record<string, unknown>) => {
    const error = await insertarFila(dataSource, tabla, valores);
    if (error) throw new Error(`${tabla}: ${JSON.stringify(error)}`);
  };

  const quedan = async (tabla: string) =>
    (
      (await dataSource.query(
        `SELECT COUNT(*)::int AS total FROM "${tabla}"`
      )) as { total: number }[]
    )[0].total;

  beforeAll(async () => {
    dataSource = new DataSource({
      type: "postgres",
      url: process.env.DATABASE_URL,
      entities,
      synchronize: true,
    });
    await dataSource.initialize();
    worker = new PurgaDeCaducadosWorker(dataSource, {
      get: () => undefined,
    } as never);
  }, 60000);

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  beforeEach(async () => {
    await dataSource.query(
      `TRUNCATE TABLE "email_verifications", "password_resets",
         "bloqueos_de_acceso", "audit_logs", "users" CASCADE`
    );
    usuario = randomUUID();
    await fila("users", { id: usuario, email: `${usuario}@prueba.co` });
  });

  it("borra los enlaces caducados hace más de una semana y deja los demás", async () => {
    for (const tabla of ["email_verifications", "password_resets"]) {
      await fila(tabla, {
        id: randomUUID(),
        user_id: usuario,
        token_hash: randomUUID(),
        expires_at: haceDias(8),
      });
      await fila(tabla, {
        id: randomUUID(),
        user_id: usuario,
        token_hash: randomUUID(),
        expires_at: haceDias(2),
      });
    }

    const borradas = await worker.purgar();

    expect(borradas).toMatchObject({
      email_verifications: 1,
      password_resets: 1,
    });
    expect(await quedan("email_verifications")).toBe(1);
    expect(await quedan("password_resets")).toBe(1);
  });

  it("olvida los bloqueos sin actividad, pero no uno vigente", async () => {
    await fila("bloqueos_de_acceso", {
      user_id: usuario,
      ip: "10.0.0.1",
      bloqueado_hasta: null,
      updated_at: haceDias(31),
    });
    await fila("bloqueos_de_acceso", {
      user_id: usuario,
      ip: "10.0.0.2",
      bloqueado_hasta: new Date(Date.now() + DIA),
      updated_at: haceDias(31),
    });
    await fila("bloqueos_de_acceso", {
      user_id: usuario,
      ip: "10.0.0.3",
      bloqueado_hasta: null,
      updated_at: haceDias(3),
    });

    const borradas = await worker.purgar();

    expect(borradas.bloqueos_de_acceso).toBe(1);
    const ips = (
      (await dataSource.query(
        `SELECT "ip" FROM "bloqueos_de_acceso" ORDER BY "ip"`
      )) as { ip: string }[]
    ).map((r) => r.ip);
    expect(ips).toEqual(["10.0.0.2", "10.0.0.3"]);
  });

  it("borra la auditoría de más de un año y deja la reciente", async () => {
    const registro = (creado: Date) =>
      fila("audit_logs", {
        id: randomUUID(),
        user_id: usuario,
        action: "MEMBERSHIP_CREATED",
        entity: "memberships",
        created_at: creado,
      });
    await registro(haceDias(366));
    await registro(haceDias(300));

    const borradas = await worker.purgar();

    expect(borradas.audit_logs).toBe(1);
    expect(await quedan("audit_logs")).toBe(1);
  });
});

import { randomUUID } from "crypto";
import { DataSource } from "typeorm";
import { insertarFila } from "@beautyspot/database";
import { Role } from "@beautyspot/shared-types";
import { entities } from "../orm-entities";
import { Membership } from "../entities/membership.entity";
import { AuditLog } from "../entities/audit-log.entity";
import { MembershipsService } from "../modules/memberships/memberships.service";
import { AuthEventListeners } from "../modules/event-listeners/auth-event-listeners.service";

/**
 * El dueño de un negocio nuevo llega por dos vías —la llamada de core y su
 * evento—, a veces a la vez; contra Postgres real queda una sola membresía
 * (`npm run test:int`).
 */
describe("Integración: membresía del dueño de un negocio nuevo", () => {
  let dataSource: DataSource;
  let memberships: MembershipsService;
  let listeners: AuthEventListeners;
  let dueno: string;
  const negocio = randomUUID();

  beforeAll(async () => {
    dataSource = new DataSource({
      type: "postgres",
      url: process.env.DATABASE_URL,
      entities,
      synchronize: true,
    });
    await dataSource.initialize();
    memberships = new MembershipsService(
      dataSource.getRepository(Membership),
      dataSource.getRepository(AuditLog),
      dataSource,
      { bumpVersion: async () => 1 } as never,
      { enqueue: async () => undefined } as never
    );
    listeners = new AuthEventListeners(memberships);
  }, 60000);

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  beforeEach(async () => {
    await dataSource.query('TRUNCATE TABLE "memberships", "users" CASCADE');
    dueno = randomUUID();
    const error = await insertarFila(dataSource, "users", {
      id: dueno,
      email: `${dueno}@prueba.co`,
    });
    if (error) throw new Error(JSON.stringify(error));
  });

  const evento = () =>
    ({
      eventId: randomUUID(),
      payload: {
        businessId: negocio,
        slug: "salon",
        name: "Salón",
        businessType: "BARBERIA",
        ownerId: dueno,
      },
    }) as never;

  it("la llamada y el evento a la vez dejan una membresía OWNER aceptada", async () => {
    const llamada = () =>
      memberships.asegurar({
        userId: dueno,
        businessId: negocio,
        role: Role.OWNER,
      });

    await Promise.all([
      llamada(),
      listeners.handleBusinessCreated(evento()),
      llamada(),
    ]);

    const filas = await dataSource
      .getRepository(Membership)
      .findBy({ userId: dueno, businessId: negocio });
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ role: Role.OWNER, active: true });
    expect(filas[0].acceptedAt).not.toBeNull();
  });

  it("el evento repetido no hace nada", async () => {
    await listeners.handleBusinessCreated(evento());
    await listeners.handleBusinessCreated(evento());

    expect(
      await dataSource
        .getRepository(Membership)
        .countBy({ userId: dueno, businessId: negocio })
    ).toBe(1);
  });
});

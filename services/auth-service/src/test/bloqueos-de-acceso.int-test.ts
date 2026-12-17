import { DataSource } from "typeorm";
import { MAX_INTENTOS_FALLIDOS } from "@beautyspot/shared-constants";
import { OutboxMessageEntity, OutboxService } from "@beautyspot/nest-common";
import { EventNames } from "@beautyspot/event-types";
import { entities } from "../orm-entities";
import { User } from "../entities/user.entity";
import { BloqueosDeAccesoService } from "../modules/auth/bloqueos-de-acceso.service";

const ATACANTE = "198.51.100.66";
const TITULAR = "203.0.113.7";

/**
 * Comprueba contra Postgres real que los fallos se cuentan por cuenta e IP:
 * quien falla bloquea su IP y no la del titular, los intentos simultáneos
 * bloquean una sola vez y el titular recibe un único aviso
 * (`npm run test:int`).
 */
describe("Integración: bloqueo de acceso por cuenta e IP", () => {
  let dataSource: DataSource;
  let bloqueos: BloqueosDeAccesoService;
  let usuario: User;

  const leer = () =>
    dataSource.getRepository(User).findOneByOrFail({ id: usuario.id });

  beforeAll(async () => {
    dataSource = new DataSource({
      type: "postgres",
      url: process.env.DATABASE_URL,
      entities,
      synchronize: true,
    });
    await dataSource.initialize();
    bloqueos = new BloqueosDeAccesoService(dataSource, new OutboxService());
  }, 60000);

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  beforeEach(async () => {
    await dataSource.query(
      'TRUNCATE TABLE "bloqueos_de_acceso", "outbox_messages", "users" CASCADE'
    );
    usuario = await dataSource.getRepository(User).save(
      dataSource.getRepository(User).create({
        email: "duena@example.com",
        password: "hash",
        name: "Dueña",
        emailVerified: true,
      })
    );
  });

  const fallar = async (ip: string, veces: number) => {
    for (let i = 0; i < veces; i++) {
      await bloqueos.anotarFallo(await leer(), ip);
    }
  };

  it("quien falla bloquea su IP y el titular sigue entrando desde la suya", async () => {
    await fallar(ATACANTE, MAX_INTENTOS_FALLIDOS);

    expect(
      await bloqueos.bloqueoVigente(await leer(), ATACANTE)
    ).not.toBeNull();
    expect(await bloqueos.bloqueoVigente(await leer(), TITULAR)).toBeNull();
  });

  it("muchos intentos a la vez bloquean una sola vez y avisan una sola", async () => {
    const actual = await leer();
    await Promise.all(
      Array.from({ length: MAX_INTENTOS_FALLIDOS * 3 }, () =>
        bloqueos.anotarFallo(actual, ATACANTE)
      )
    );

    const [fila] = await dataSource.query(
      `SELECT "bloqueos" FROM "bloqueos_de_acceso" WHERE "ip" = $1`,
      [ATACANTE]
    );
    expect(fila.bloqueos).toBe(1);
    expect(
      await dataSource.getRepository(OutboxMessageEntity).count({
        where: { eventType: EventNames.AUTH_CUENTA_BLOQUEADA },
      })
    ).toBe(1);
  });

  it("recuperar la contraseña levanta los bloqueos de todas las IP", async () => {
    await fallar(ATACANTE, MAX_INTENTOS_FALLIDOS);

    await dataSource.transaction((m) => bloqueos.levantarTodos(m, usuario.id));

    expect(await bloqueos.bloqueoVigente(await leer(), ATACANTE)).toBeNull();
  });
});

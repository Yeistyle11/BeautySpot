import { DataSource, Repository } from "typeorm";
import { entities } from "../orm-entities";
import { Business } from "../entities/business.entity";
import { Client } from "../entities/client.entity";
import { ClientsService } from "../modules/clients/clients.service";

const NEGOCIO = "11111111-1111-4111-8111-111111111111";

/**
 * Fusión de fichas contra Postgres real: los índices únicos de correo y
 * teléfono por negocio, y el bloqueo de las dos filas, solo los aplica la base.
 */
describe("Integración: fusionar fichas", () => {
  let dataSource: DataSource;
  let clientes: Repository<Client>;
  let service: ClientsService;
  const encolados: unknown[] = [];

  beforeAll(async () => {
    dataSource = new DataSource({
      type: "postgres",
      url: process.env.DATABASE_URL,
      entities,
      synchronize: true,
    });
    await dataSource.initialize();
    clientes = dataSource.getRepository(Client);

    // La fusión solo usa el repositorio, la transacción y el outbox.
    service = new ClientsService(
      clientes,
      {} as never,
      dataSource,
      {
        enqueue: async (_manager: unknown, evento: unknown) => {
          encolados.push(evento);
        },
      } as never,
      {} as never,
      {} as never,
      {} as never
    );
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  beforeEach(async () => {
    encolados.length = 0;
    await dataSource.query('TRUNCATE TABLE "clients", "businesses" CASCADE');
    await dataSource.getRepository(Business).save({
      id: NEGOCIO,
      name: "Salón de prueba",
      slug: "salon-de-prueba",
      timezone: "America/Bogota",
    });
  });

  const crear = (datos: Partial<Client>) =>
    clientes.save(
      clientes.create({ businessId: NEGOCIO, active: true, ...datos })
    );

  // El caso en que más falta hace fusionar: dos fichas de la misma persona,
  // una con el teléfono y otra con el correo.
  it("fusiona fichas con contactos que se complementan", async () => {
    const conTelefono = await crear({
      name: "Ana Gómez",
      phone: "+573001112233",
      loyaltyPoints: 100,
    });
    const conCorreo = await crear({
      name: "Ana G.",
      email: "ana@correo.local",
      loyaltyPoints: 50,
    });

    const fusionada = await service.fusionar(
      NEGOCIO,
      conTelefono.id,
      conCorreo.id
    );

    expect(fusionada).toMatchObject({
      phone: "+573001112233",
      email: "ana@correo.local",
      loyaltyPoints: 150,
    });
    const absorbida = await clientes.findOneByOrFail({ id: conCorreo.id });
    expect(absorbida).toMatchObject({
      mergedIntoId: conTelefono.id,
      active: false,
      email: null,
      phone: null,
      loyaltyPoints: 0,
    });
    expect(encolados).toHaveLength(1);
  });

  it("los puntos de la absorbida no se pueden canjear después", async () => {
    const buena = await crear({ name: "Ana", loyaltyPoints: 0 });
    const duplicada = await crear({ name: "Ana bis", loyaltyPoints: 80 });

    await service.fusionar(NEGOCIO, buena.id, duplicada.id);

    await expect(
      service.redeemLoyaltyPoints(duplicada.id, NEGOCIO, 80)
    ).resolves.toBe(false);
    await expect(
      service.redeemLoyaltyPoints(buena.id, NEGOCIO, 80)
    ).resolves.toBe(true);
  });

  // Un canje simultáneo espera al bloqueo de la fusión y ve el saldo ya movido.
  it("un canje a la vez que la fusión no gasta los puntos dos veces", async () => {
    const buena = await crear({ name: "Ana", loyaltyPoints: 0 });
    const duplicada = await crear({ name: "Ana bis", loyaltyPoints: 80 });

    const [, canjeEnLaAbsorbida] = await Promise.all([
      service.fusionar(NEGOCIO, buena.id, duplicada.id),
      service.redeemLoyaltyPoints(duplicada.id, NEGOCIO, 80),
    ]);

    const final = await clientes.findOneByOrFail({ id: buena.id });
    // O el canje entró antes (y la superviviente no los hereda), o después (y
    // no encontró saldo): nunca los dos.
    expect(final.loyaltyPoints).toBe(canjeEnLaAbsorbida ? 0 : 80);
  });
});

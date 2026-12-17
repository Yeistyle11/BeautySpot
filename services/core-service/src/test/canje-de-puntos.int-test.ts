import { randomUUID } from "crypto";
import { DataSource } from "typeorm";
import { entities } from "../orm-entities";
import { Business } from "../entities/business.entity";
import { Client } from "../entities/client.entity";
import {
  CanjeDePuntos,
  EstadoDelCanje,
} from "../entities/canje-de-puntos.entity";
import { CanjesService } from "../modules/canjes/canjes.service";
import { ClientsService } from "../modules/clients/clients.service";

const NEGOCIO = "11111111-1111-4111-8111-111111111111";
const CLIENTE = "22222222-2222-4222-8222-222222222222";

/**
 * Comprueba contra Postgres real que un canje de puntos se descuenta una sola
 * vez por intento, aunque lleguen dos reservas a la vez, y que la devolución
 * solo actúa sobre lo reservado (`npm run test:int`).
 */
describe("Integración: canje de puntos por intento de cobro", () => {
  let dataSource: DataSource;
  let canjes: CanjesService;
  /** Payment, según la prueba: si el cobro del intento existe. */
  let cobroExiste: boolean | Error;

  const saldo = async () =>
    (await dataSource.getRepository(Client).findOneByOrFail({ id: CLIENTE }))
      .loyaltyPoints;

  const estado = async (solicitudId: string) =>
    (
      await dataSource
        .getRepository(CanjeDePuntos)
        .findOneByOrFail({ businessId: NEGOCIO, solicitudId })
    ).estado;

  beforeAll(async () => {
    dataSource = new DataSource({
      type: "postgres",
      url: process.env.DATABASE_URL,
      entities,
      synchronize: true,
    });
    await dataSource.initialize();

    // Solo los dos movimientos de saldo de ClientsService, sobre su repositorio
    // real: el resto de sus dependencias no interviene.
    const repo = dataSource.getRepository(Client);
    const clients = {
      redeemLoyaltyPoints: (...args: unknown[]) =>
        ClientsService.prototype.redeemLoyaltyPoints.apply(
          { repo },
          args as never
        ),
      addLoyaltyPoints: (...args: unknown[]) =>
        ClientsService.prototype.addLoyaltyPoints.apply(
          { repo },
          args as never
        ),
    };
    const http = {
      pedir: async () => {
        if (cobroExiste instanceof Error) throw cobroExiste;
        return { existe: cobroExiste };
      },
    };
    canjes = new CanjesService(dataSource, clients as never, http as never);
  }, 60000);

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  beforeEach(async () => {
    await dataSource.query(
      'TRUNCATE TABLE "canjes_de_puntos", "clients", "businesses" CASCADE'
    );
    await dataSource.getRepository(Business).save({
      id: NEGOCIO,
      name: "Salón de prueba",
      slug: `salon-${randomUUID().slice(0, 8)}`,
      timezone: "America/Bogota",
    });
    await dataSource.getRepository(Client).save({
      id: CLIENTE,
      businessId: NEGOCIO,
      name: "Cliente",
      loyaltyPoints: 100,
    });
    cobroExiste = false;
  });

  const intento = (solicitudId: string) => ({
    businessId: NEGOCIO,
    clientId: CLIENTE,
    solicitudId,
  });

  // El reenvío de un cobro cuya respuesta se perdió reserva otra vez.
  it("reservar dos veces el mismo intento descuenta una sola", async () => {
    const solicitud = randomUUID();

    await canjes.reservar(intento(solicitud), 40);
    await canjes.reservar(intento(solicitud), 40);

    expect(await saldo()).toBe(60);
  });

  it("dos reservas simultáneas del mismo intento descuentan una sola", async () => {
    const solicitud = randomUUID();

    const resultados = await Promise.all([
      canjes.reservar(intento(solicitud), 40),
      canjes.reservar(intento(solicitud), 40),
    ]);

    expect(resultados).toEqual([true, true]);
    expect(await saldo()).toBe(60);
  });

  it("devolver dos veces devuelve una sola", async () => {
    const solicitud = randomUUID();
    await canjes.reservar(intento(solicitud), 40);

    await canjes.devolver(NEGOCIO, solicitud);
    await canjes.devolver(NEGOCIO, solicitud);

    expect(await saldo()).toBe(100);
    expect(await estado(solicitud)).toBe(EstadoDelCanje.DEVUELTO);
  });

  it("el barrido devuelve el canje viejo sin cobro y confirma el que lo tiene", async () => {
    const sinCobro = randomUUID();
    const conCobro = randomUUID();
    await canjes.reservar(intento(sinCobro), 30);
    await canjes.reservar(intento(conCobro), 20);
    await dataSource.query(
      `UPDATE "canjes_de_puntos" SET "created_at" = now() - interval '1 hour'`
    );

    cobroExiste = false;
    await dataSource.query(
      `UPDATE "canjes_de_puntos" SET "created_at" = now() WHERE "solicitud_id" = $1`,
      [conCobro]
    );
    await canjes.barrer();
    expect(await estado(sinCobro)).toBe(EstadoDelCanje.DEVUELTO);

    cobroExiste = true;
    await dataSource.query(
      `UPDATE "canjes_de_puntos" SET "created_at" = now() - interval '1 hour' WHERE "solicitud_id" = $1`,
      [conCobro]
    );
    await canjes.barrer();
    expect(await estado(conCobro)).toBe(EstadoDelCanje.CONFIRMADO);

    expect(await saldo()).toBe(80);
  });

  it("con payment caído el barrido no devuelve nada", async () => {
    const solicitud = randomUUID();
    await canjes.reservar(intento(solicitud), 40);
    await dataSource.query(
      `UPDATE "canjes_de_puntos" SET "created_at" = now() - interval '1 hour'`
    );
    cobroExiste = new Error("payment-service no disponible");

    await canjes.barrer();

    expect(await estado(solicitud)).toBe(EstadoDelCanje.RESERVADO);
    expect(await saldo()).toBe(60);
  });
});

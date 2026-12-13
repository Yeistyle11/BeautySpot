import { DataSource } from "typeorm";
import { OutboxService } from "@beautyspot/nest-common";
import { PaymentMethod, PaymentStatus } from "@beautyspot/shared-types";
import { entities } from "../orm-entities";
import { PaymentEntity } from "../modules/payments/payment.entity";
import { CashMovementEntity } from "../modules/cash-register/cash-movement.entity";
import { CashRegisterService } from "../modules/cash-register/cash-register.service";
import { CashSessionEntity } from "../modules/cash-register/cash-session.entity";
import { PaymentsService } from "../modules/payments/payments.service";
import { pedirSimulado } from "./core-simulado";

const NEGOCIO = "11111111-1111-4111-8111-111111111111";
const CLIENTE = "22222222-2222-4222-8222-222222222222";
const USUARIO = "33333333-3333-4333-8333-333333333333";

/**
 * Devoluciones y correcciones simultáneas del mismo cobro contra Postgres real
 * (`npm run test:int`): el bloqueo de la fila las aplica una detrás de otra.
 */
describe("Integración: devoluciones a la vez del mismo cobro", () => {
  let dataSource: DataSource;
  let caja: CashRegisterService;
  let pagos: PaymentsService;

  beforeAll(async () => {
    dataSource = new DataSource({
      type: "postgres",
      url: process.env.DATABASE_URL,
      entities,
      synchronize: true,
    });
    await dataSource.initialize();

    caja = new CashRegisterService(
      dataSource.getRepository(CashSessionEntity),
      dataSource,
      new OutboxService(),
      { pedirONulo: jest.fn().mockResolvedValue(null) } as never
    );
    pagos = new PaymentsService(
      dataSource.getRepository(PaymentEntity),
      dataSource,
      new OutboxService(),
      { de: jest.fn().mockResolvedValue("America/Bogota") } as never,
      { pedir: pedirSimulado() } as never
    );
  }, 60000);

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  let cobro: PaymentEntity;

  beforeEach(async () => {
    await dataSource.query(
      'TRUNCATE TABLE "cash_movements", "cash_sessions", "payments", "outbox_messages" CASCADE'
    );
    await caja.openSession(NEGOCIO, USUARIO, { openingAmount: 0 } as never);
    cobro = await pagos.create(NEGOCIO, {
      clientId: CLIENTE,
      amount: 100000,
      method: PaymentMethod.CASH,
      registeredBy: USUARIO,
    });
  });

  const releer = () =>
    dataSource.getRepository(PaymentEntity).findOneByOrFail({ id: cobro.id });

  const devolver = (refundAmount?: number) =>
    pagos.refundPayment(cobro.id, NEGOCIO, {
      refundAmount,
      refundedBy: USUARIO,
    });

  it("dos devoluciones parciales a la vez se acumulan", async () => {
    await Promise.all([devolver(30000), devolver(20000)]);

    const final = await releer();
    expect(final.status).toBe(PaymentStatus.PARTIALLY_REFUNDED);
    expect(Number(final.refundAmount)).toBe(50000);
  });

  it("dos que juntas pasan del cobro: una entra y la otra se rechaza", async () => {
    const resultados = await Promise.allSettled([
      devolver(60000),
      devolver(60000),
    ]);

    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const final = await releer();
    expect(Number(final.refundAmount)).toBe(60000);
    // Del cajón solo salió la devolución que entró.
    const salidas = await dataSource.getRepository(CashMovementEntity).find({
      where: { paymentId: cobro.id, concept: `Reembolso ${cobro.id}` },
    });
    expect(salidas.map((s) => Number(s.amount))).toEqual([60000]);
  });

  it("devolver lo que queda deja el cobro REFUNDED", async () => {
    await devolver(30000);
    await devolver();

    const final = await releer();
    expect(final.status).toBe(PaymentStatus.REFUNDED);
    expect(Number(final.refundAmount)).toBe(100000);
    await expect(devolver(1)).rejects.toThrow("ya se devolvió entero");
  });

  it("una corrección no reescribe un cobro que se acaba de devolver", async () => {
    const resultados = await Promise.allSettled([
      devolver(),
      pagos.correctPayment(cobro.id, NEGOCIO, {
        amount: 120000,
        reason: "importe mal tecleado",
        editedBy: USUARIO,
      }),
    ]);

    const final = await releer();
    if (final.status === PaymentStatus.REFUNDED) {
      // Ganó la devolución: la corrección se rechazó y el importe es el de antes.
      expect(resultados[1].status).toBe("rejected");
      expect(Number(final.amount)).toBe(100000);
    } else {
      // Ganó la corrección: la devolución vio el importe nuevo.
      expect(Number(final.amount)).toBe(120000);
    }
    expect(Number(final.refundAmount ?? 0)).toBeLessThanOrEqual(
      Number(final.amount)
    );
  });
});

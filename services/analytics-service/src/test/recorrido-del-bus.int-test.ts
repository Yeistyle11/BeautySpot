import { INestApplication } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { TypeOrmModule } from "@nestjs/typeorm";
import { randomUUID } from "crypto";
import { DataSource } from "typeorm";
import {
  AppointmentRescheduledEvent,
  EventNames,
  NombreDeEvento,
  PaymentRegisteredPayload,
  RefundProcessedPayload,
} from "@beautyspot/event-types";
import {
  IdempotencyModule,
  OutboxMessageEntity,
  OutboxModule,
  OutboxRelayWorker,
  OutboxService,
  ProcessedEventsPurgeWorker,
  ZonaDelNegocioService,
} from "@beautyspot/nest-common";
import { PaymentMethod } from "@beautyspot/shared-types";
import { entities } from "../orm-entities";
import { AnalyticsEventListenersModule } from "../modules/event-listeners/analytics-event-listeners.module";
import { CapacidadWorker } from "../modules/metrics/capacidad.worker";
import { DailyMetricEntity } from "../entities/daily-metric.entity";

const NEGOCIO = "11111111-1111-4111-8111-111111111111";
const PROFESIONAL = "22222222-2222-4222-8222-222222222222";

/**
 * El recorrido entero de un evento, con la infraestructura real: el productor
 * lo escribe en el outbox con `OutboxService`, el relay lo publica en RabbitMQ
 * y analytics lo consume por la cola y el binding que declara
 * `@RabbitSubscribe`. Los unit tests llaman al listener a mano y no ven un
 * binding mal declarado ni una routing key que no coincide.
 *
 * El outbox vive aquí en la base de analytics: en producción está en la del
 * productor, pero el recorrido desde la tabla hasta el consumidor es el mismo.
 */
describe("Integración: outbox → RabbitMQ → consumidor de analytics", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let outbox: OutboxService;
  let relay: OutboxRelayWorker;

  beforeAll(async () => {
    // El relay se sondea a mano: así el test decide cuándo se publica.
    process.env.OUTBOX_RELAY_ENABLED = "false";

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        TypeOrmModule.forRoot({
          type: "postgres",
          url: process.env.DATABASE_URL,
          entities: [...entities, OutboxMessageEntity],
          synchronize: true,
          dropSchema: true,
          logging: false,
        }),
        IdempotencyModule,
        OutboxModule,
        AnalyticsEventListenersModule,
      ],
    })
      // Lo que aquí no se prueba: el huso (core) y los barridos periódicos.
      .overrideProvider(ZonaDelNegocioService)
      .useValue({ de: async () => "America/Bogota" })
      .overrideProvider(CapacidadWorker)
      .useValue({})
      .overrideProvider(ProcessedEventsPurgeWorker)
      .useValue({})
      .compile();

    app = moduleRef.createNestApplication();
    await app.init();

    dataSource = app.get(DataSource);
    outbox = app.get(OutboxService);
    relay = app.get(OutboxRelayWorker);
  }, 60000);

  afterAll(async () => {
    await app?.close();
  });

  /** Escribe el evento en el outbox, como lo hace el productor en su transacción. */
  const encolar = (eventType: NombreDeEvento, payload: object) =>
    dataSource.transaction((manager) =>
      outbox.enqueue(manager, {
        eventType,
        aggregateType: "prueba",
        aggregateId: randomUUID(),
        payload: { ...payload },
      })
    );

  const metricaDel = (date: string) =>
    dataSource
      .getRepository(DailyMetricEntity)
      .findOne({ where: { businessId: NEGOCIO, date } });

  /** Espera a que el consumidor deje la métrica como se espera. */
  const esperarA = async (
    date: string,
    cumple: (m: DailyMetricEntity | null) => boolean
  ): Promise<DailyMetricEntity | null> => {
    const limite = Date.now() + 15_000;
    let metrica = await metricaDel(date);
    while (!cumple(metrica) && Date.now() < limite) {
      await new Promise((r) => setTimeout(r, 200));
      metrica = await metricaDel(date);
    }
    return metrica;
  };

  const cobro = (amount: number, date: string): PaymentRegisteredPayload => ({
    paymentId: randomUUID(),
    businessId: NEGOCIO,
    clientId: randomUUID(),
    amount,
    date,
    method: PaymentMethod.CASH,
  });

  it("un cobro llega a los ingresos del día", async () => {
    await encolar(
      EventNames.PAYMENT_PAYMENT_REGISTERED,
      cobro(100_000, "2026-12-01")
    );
    await relay.poll();

    const metrica = await esperarA(
      "2026-12-01",
      (m) => m?.totalRevenue === 100_000
    );
    expect(metrica).toMatchObject({ totalRevenue: 100_000, ventas: 1 });
  });

  // Una reentrega real: el relay se cayó tras publicar y antes de anotarlo,
  // su reserva venció y otro sondeo publica el mismo mensaje. El consumidor
  // no lo cuenta dos veces.
  it("el mismo evento publicado dos veces cuenta una", async () => {
    const mensaje = await encolar(
      EventNames.PAYMENT_PAYMENT_REGISTERED,
      cobro(50_000, "2026-12-02")
    );
    await relay.poll();
    await esperarA("2026-12-02", (m) => m?.totalRevenue === 50_000);

    await dataSource.query(
      `UPDATE "outbox_messages"
          SET "status" = 'PENDING', "processed_at" = NULL,
              "next_attempt_at" = now() - interval '1 second'
        WHERE "id" = $1`,
      [mensaje.id]
    );
    await relay.poll();
    // Se publicó de nuevo: si no, la prueba pasaría sin reentrega.
    const [republicado] = await dataSource.query(
      `SELECT "status", "attempts" FROM "outbox_messages" WHERE "id" = $1`,
      [mensaje.id]
    );
    expect(republicado).toEqual({ status: "PROCESSED", attempts: 2 });
    // Un cobro más detrás, en la misma cola: cuando llega, la reentrega que
    // iba delante ya se procesó.
    await encolar(
      EventNames.PAYMENT_PAYMENT_REGISTERED,
      cobro(1, "2026-12-02")
    );
    await relay.poll();

    const metrica = await esperarA(
      "2026-12-02",
      (m) => m?.totalRevenue === 50_001
    );
    expect(metrica).toMatchObject({ totalRevenue: 50_001, ventas: 2 });
  });

  it("una devolución resta del día del cobro", async () => {
    await encolar(
      EventNames.PAYMENT_PAYMENT_REGISTERED,
      cobro(80_000, "2026-12-03")
    );
    await relay.poll();
    await esperarA("2026-12-03", (m) => m?.totalRevenue === 80_000);

    const devolucion: RefundProcessedPayload = {
      paymentId: randomUUID(),
      businessId: NEGOCIO,
      clientId: randomUUID(),
      originalAmount: 80_000,
      refundAmount: 30_000,
      reason: "Servicio incompleto",
      refundedAt: new Date().toISOString(),
      date: "2026-12-03",
    };
    await encolar(EventNames.PAYMENT_REFUND_PROCESSED, devolucion);
    await relay.poll();

    const metrica = await esperarA(
      "2026-12-03",
      (m) => m?.totalRevenue === 50_000
    );
    expect(metrica).toMatchObject({ totalRevenue: 50_000, ventas: 1 });
  });

  it("una cita reagendada pasa al día nuevo", async () => {
    const cita = {
      appointmentId: randomUUID(),
      businessId: NEGOCIO,
      clientId: randomUUID(),
      professionalId: PROFESIONAL,
      date: "2026-12-10",
      startTime: "10:00",
      endTime: "11:00",
      totalAmount: 40_000,
    };
    await encolar(EventNames.BOOKING_APPOINTMENT_CREATED, cita);
    await relay.poll();
    await esperarA("2026-12-10", (m) => m?.totalAppointments === 1);

    const reagendada: AppointmentRescheduledEvent["payload"] = {
      ...cita,
      date: "2026-12-12",
      previousDate: "2026-12-10",
      previousStartTime: "10:00",
    };
    await encolar(EventNames.BOOKING_APPOINTMENT_RESCHEDULED, reagendada);
    await relay.poll();

    const nuevo = await esperarA(
      "2026-12-12",
      (m) => m?.totalAppointments === 1
    );
    expect(nuevo?.totalAppointments).toBe(1);
    expect((await metricaDel("2026-12-10"))?.totalAppointments).toBe(0);
  });

  it("el relay anota como publicado lo que el broker confirmó", async () => {
    const pendientes = await dataSource.query(
      `SELECT count(*)::int AS n FROM "outbox_messages" WHERE "status" <> 'PROCESSED'`
    );
    expect(pendientes[0].n).toBe(0);
  });
});

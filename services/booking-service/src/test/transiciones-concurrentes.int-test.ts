import { DataSource } from "typeorm";
import { join } from "path";
import { BadRequestException, ConflictException } from "@nestjs/common";
import {
  FichasDelUsuarioService,
  InternalHttpClient,
  OutboxService,
  RedisCacheService,
  ZonaDelNegocioService,
} from "@beautyspot/nest-common";
import { AppointmentStatus, CancelReason } from "@beautyspot/shared-types";
import { EventNames } from "@beautyspot/event-types";
import { createMigrationDataSourceOptions } from "@beautyspot/database";
import { entities } from "../orm-entities";
import { AppointmentsService } from "../modules/appointments/appointments.service";
import { AvailabilityQueryService } from "../modules/appointments/availability-query.service";
import { HorarioDelNegocioService } from "../modules/appointments/horario-del-negocio.service";
import { PoliticaDeReservaService } from "../modules/appointments/politica-de-reserva.service";
import { Appointment } from "../entities/appointment.entity";
import { AppointmentServiceEntity } from "../entities/appointment-service.entity";
import { Availability } from "../entities/availability.entity";
import { BlockedSlot } from "../entities/blocked-slot.entity";

const NEGOCIO = "11111111-1111-4111-8111-111111111111";
const PROFESIONAL = "22222222-2222-4222-8222-222222222222";
const CLIENTE = "33333333-3333-4333-8333-333333333333";

/**
 * Comprueba contra Postgres real que dos cambios de estado simultáneos sobre la
 * misma cita no se aplican los dos: el segundo responde 409 y no emite evento.
 * Requiere la infraestructura levantada; se ejecuta con `npm run test:int`.
 */
describe("Integración: los cambios de estado de una cita no se pisan", () => {
  let dataSource: DataSource;
  let citas: AppointmentsService;
  const outbox = { enqueue: jest.fn().mockResolvedValue(undefined) };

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

    const http = { pedir: jest.fn(), enviar: jest.fn() };
    const zonas = {
      de: jest.fn().mockResolvedValue("America/Bogota"),
    } as unknown as ZonaDelNegocioService;
    const disponibilidad = new AvailabilityQueryService(
      dataSource.getRepository(Appointment),
      dataSource.getRepository(Availability),
      dataSource.getRepository(BlockedSlot),
      dataSource.getRepository(AppointmentServiceEntity),
      zonas,
      {
        tramosDelDia: jest.fn().mockResolvedValue(null),
      } as unknown as HorarioDelNegocioService,
      { pedir: jest.fn() } as unknown as InternalHttpClient
    );

    citas = new AppointmentsService(
      dataSource.getRepository(Appointment),
      dataSource,
      outbox as unknown as OutboxService,
      http as unknown as InternalHttpClient,
      disponibilidad,
      zonas,
      {
        remember: (_c: string, _t: number, cargar: () => unknown) => cargar(),
      } as unknown as RedisCacheService,
      {
        horasMinimasDeCancelacion: jest.fn().mockResolvedValue(2),
      } as unknown as PoliticaDeReservaService,
      new FichasDelUsuarioService(http as unknown as InternalHttpClient)
    );
  }, 60000);

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  let cita: string;

  beforeEach(async () => {
    outbox.enqueue.mockClear();
    await dataSource.query(
      'TRUNCATE TABLE "appointment_services", "appointments" CASCADE'
    );
    // Ya pasada, para que se pueda completar o marcar como no asistida.
    const [fila] = await dataSource.query(
      `INSERT INTO "appointments"
        ("id", "business_id", "client_id", "professional_id", "date",
         "start_time", "end_time", "status", "totalAmount")
       VALUES (gen_random_uuid(), $1, $2, $3, '2026-01-15',
               '10:00', '11:00', $4, 50000)
       RETURNING "id"`,
      [NEGOCIO, CLIENTE, PROFESIONAL, AppointmentStatus.CONFIRMED]
    );
    cita = fila.id;
  });

  const estado = async () =>
    (await dataSource.getRepository(Appointment).findOneByOrFail({ id: cita }))
      .status;

  const eventos = () =>
    outbox.enqueue.mock.calls.map(
      ([, mensaje]) => (mensaje as { eventType: string }).eventType
    );

  it("un doble «completar» emite un solo COMPLETED", async () => {
    const resultados = await Promise.allSettled([
      citas.complete(cita, NEGOCIO),
      citas.complete(cita, NEGOCIO),
    ]);

    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const [rechazo] = resultados.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected"
    );
    // El perdedor cae en la comprobación previa (400, si lee la cita ya
    // completada) o en el UPDATE condicionado (409, si leyó antes): depende de
    // quién llegue antes, y las dos son correctas.
    expect([ConflictException, BadRequestException]).toContainEqual(
      rechazo.reason.constructor
    );
    expect(eventos()).toEqual([EventNames.BOOKING_APPOINTMENT_COMPLETED]);
    expect(await estado()).toBe(AppointmentStatus.COMPLETED);
  });

  it("completar y cancelar a la vez: gana uno y solo él emite su evento", async () => {
    const resultados = await Promise.allSettled([
      citas.complete(cita, NEGOCIO),
      citas.cancel(cita, NEGOCIO, { tipo: CancelReason.NEGOCIO_CANCELA }),
    ]);

    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(eventos()).toHaveLength(1);
    const final = await estado();
    expect(eventos()[0]).toBe(
      final === AppointmentStatus.COMPLETED
        ? EventNames.BOOKING_APPOINTMENT_COMPLETED
        : EventNames.BOOKING_APPOINTMENT_CANCELLED
    );
  });

  it("no se cancela una cita que otro acaba de completar", async () => {
    await citas.complete(cita, NEGOCIO);

    await expect(
      citas.cancel(cita, NEGOCIO, { tipo: CancelReason.NEGOCIO_CANCELA })
    ).rejects.toThrow();
    expect(await estado()).toBe(AppointmentStatus.COMPLETED);
  });
});

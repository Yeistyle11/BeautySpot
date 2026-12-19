import { DataSource } from "typeorm";
import { join } from "path";
import {
  FichasDelUsuarioService,
  InternalHttpClient,
  OutboxService,
  RedisCacheService,
  ZonaDelNegocioService,
} from "@beautyspot/nest-common";
import { HorarioDelNegocioService } from "../modules/appointments/horario-del-negocio.service";
import { PoliticaDeReservaService } from "../modules/appointments/politica-de-reserva.service";
import { createMigrationDataSourceOptions } from "@beautyspot/database";
import { entities } from "../orm-entities";
import { AppointmentsService } from "../modules/appointments/appointments.service";
import { AvailabilityQueryService } from "../modules/appointments/availability-query.service";
import { PublicBookingService } from "../modules/public-booking/public-booking.service";
import { BlockedSlotsService } from "../modules/blocked-slots/blocked-slots.service";
import { ahoraEnElNegocio } from "../common/hora-del-negocio";
import { Appointment } from "../entities/appointment.entity";
import { AppointmentServiceEntity } from "../entities/appointment-service.entity";
import { Availability } from "../entities/availability.entity";
import { BlockedSlot } from "../entities/blocked-slot.entity";

const NEGOCIO = "11111111-1111-4111-8111-111111111111";
const PROFESIONAL = "22222222-2222-4222-8222-222222222222";
const CLIENTE_A = "33333333-3333-4333-8333-333333333333";
const CLIENTE_B = "44444444-4444-4444-8444-444444444444";
/** Más profesionales del mismo negocio, para las reservas que no compiten. */
const OTROS_PROFESIONALES = [
  "66666666-6666-4666-8666-666666666661",
  "66666666-6666-4666-8666-666666666662",
  "66666666-6666-4666-8666-666666666663",
  "66666666-6666-4666-8666-666666666664",
  "66666666-6666-4666-8666-666666666665",
];
/**
 * Fecha futura calculada, no escrita a mano: el servicio rechaza agendar en el
 * pasado y una constante fija caduca sola. El día de la semana da igual, el
 * `beforeEach` da disponibilidad los siete.
 */
const FECHA = (() => {
  const dia = new Date(`${ahoraEnElNegocio().fecha}T00:00:00Z`);
  dia.setUTCDate(dia.getUTCDate() + 30);
  return dia.toISOString().split("T")[0];
})();
const HORA = "10:00";

/**
 * Comprueba contra Postgres real que dos reservas simultáneas del mismo hueco y
 * profesional no pueden confirmarse las dos.
 * Requiere la infraestructura levantada; se ejecuta con `npm run test:int`.
 */
describe("Integración: no se puede reservar dos veces el mismo hueco", () => {
  let dataSource: DataSource;
  let citas: AppointmentsService;
  let reservaPublica: PublicBookingService;
  let bloqueos: BlockedSlotsService;

  const SERVICIO = "55555555-5555-4555-8555-555555555555";
  const servicioDeUnaHora = [SERVICIO];

  /** Lo que el catálogo del core-service responde para ese servicio. */
  const catalogo = [
    {
      id: SERVICIO,
      name: "Corte",
      price: 50000,
      duration: 60,
      procesadoDesde: null,
      procesadoMinutos: null,
      bufferDespues: 0,
    },
  ];

  const reservar = (clientId: string) =>
    citas.create(NEGOCIO, {
      professionalId: PROFESIONAL,
      clientId,
      serviceIds: servicioDeUnaHora,
      date: FECHA,
      startTime: HORA,
    });

  /** La misma reserva, pero por el camino público del marketplace. */
  const reservarComoInvitado = (nombre: string) =>
    reservaPublica.createPublicAppointment({
      businessId: NEGOCIO,
      professionalId: PROFESIONAL,
      serviceIds: servicioDeUnaHora,
      date: FECHA,
      startTime: HORA,
      guestName: nombre,
    });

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

    // El outbox se sustituye: aquí se comprueba la exclusión mutua de las citas,
    // no la publicación de eventos, que ya tiene su propio test.
    const outbox = { enqueue: jest.fn().mockResolvedValue(undefined) };

    // Las dos llamadas a core se simulan —el cliente invitado y el catálogo—:
    // aquí interesa cómo persiste la reserva, no de dónde salen esos datos.
    const http = {
      // Las fichas por las que se pregunta son del negocio de la prueba.
      pedir: jest.fn(async (_servicio: string, ruta: string) =>
        ruta.startsWith("/internal/clients/names")
          ? (new URLSearchParams(ruta.split("?")[1]).get("ids") ?? "")
              .split(",")
              .map((id) => ({ id }))
          : null
      ),
      enviar: jest
        .fn()
        .mockImplementation(async (_servicio: string, ruta: string) =>
          ruta === "/internal/services/resolve" ? catalogo : { id: CLIENTE_A }
        ),
    };

    // El negocio de la prueba vive en el huso por defecto y no tiene horario de
    // apertura configurado, así que ninguno de los dos restringe nada: aquí se
    // comprueba la exclusión mutua, no los límites de la jornada.
    const zonas = {
      de: jest.fn().mockResolvedValue("America/Bogota"),
    } as unknown as ZonaDelNegocioService;
    const horarioDelNegocio = {
      tramosDelDia: jest.fn().mockResolvedValue(null),
    } as unknown as HorarioDelNegocioService;

    const disponibilidad = new AvailabilityQueryService(
      dataSource.getRepository(Appointment),
      dataSource.getRepository(Availability),
      dataSource.getRepository(BlockedSlot),
      dataSource.getRepository(AppointmentServiceEntity),
      zonas,
      horarioDelNegocio,
      // Sin sede que resolver en estas pruebas.
      { pedir: jest.fn() } as unknown as InternalHttpClient
    );

    citas = new AppointmentsService(
      dataSource.getRepository(Appointment),
      dataSource,
      outbox as unknown as OutboxService,
      http as unknown as InternalHttpClient,
      disponibilidad,
      zonas,
      // Caché de paso: en integración interesa la consulta real, no el ahorro.
      {
        remember: (_c: string, _t: number, cargar: () => unknown) => cargar(),
      } as unknown as RedisCacheService,
      {
        horasMinimasDeCancelacion: jest.fn().mockResolvedValue(2),
      } as unknown as PoliticaDeReservaService,
      new FichasDelUsuarioService(http as unknown as InternalHttpClient)
    );

    reservaPublica = new PublicBookingService(
      http as unknown as InternalHttpClient,
      citas,
      disponibilidad
    );

    bloqueos = new BlockedSlotsService(
      dataSource.getRepository(BlockedSlot),
      zonas,
      dataSource
    );
  }, 60000);

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  beforeEach(async () => {
    await dataSource.query(
      'TRUNCATE TABLE "appointment_services", "appointments", "availabilities", "blocked_slots" CASCADE'
    );
    // El profesional atiende todos los días de 09:00 a 18:00. `create` es
    // necesario: el id lo asigna el @BeforeInsert de BaseEntity, que sólo se
    // ejecuta sobre instancias de la entidad.
    const disponibilidades = dataSource.getRepository(Availability);
    await disponibilidades.save(
      [PROFESIONAL, ...OTROS_PROFESIONALES].flatMap((professionalId) =>
        Array.from({ length: 7 }, (_, dia) =>
          disponibilidades.create({
            businessId: NEGOCIO,
            professionalId,
            dayOfWeek: dia,
            startTime: "09:00",
            endTime: "18:00",
          })
        )
      )
    );
  });

  it("acepta una reserva en un hueco libre", async () => {
    const cita = await reservar(CLIENTE_A);

    expect(cita.startTime).toBe(HORA);
    expect(cita.clientId).toBe(CLIENTE_A);
  });

  it("rechaza una segunda reserva secuencial en el mismo hueco", async () => {
    await reservar(CLIENTE_A);

    await expect(reservar(CLIENTE_B)).rejects.toThrow();

    const total = await dataSource.getRepository(Appointment).count();
    expect(total).toBe(1);
  });

  // El caso que de verdad importa: es el candado de la agenda del profesional
  // el que impide que las dos comprobaciones de conflicto lean "libre" a la vez.
  it("con dos reservas simultáneas del mismo hueco, solo una prospera", async () => {
    const resultados = await Promise.allSettled([
      reservar(CLIENTE_A),
      reservar(CLIENTE_B),
    ]);

    const aceptadas = resultados.filter((r) => r.status === "fulfilled");
    const rechazadas = resultados.filter((r) => r.status === "rejected");

    expect(aceptadas).toHaveLength(1);
    expect(rechazadas).toHaveLength(1);

    const total = await dataSource.getRepository(Appointment).count();
    expect(total).toBe(1);
  });

  // La reserva pública guardaba por su cuenta, esquivando la transacción que
  // protege al resto del servicio.
  it("con dos reservas públicas simultáneas del mismo hueco, solo una prospera", async () => {
    const resultados = await Promise.allSettled([
      reservarComoInvitado("Ana"),
      reservarComoInvitado("Luis"),
    ]);

    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);

    const total = await dataSource.getRepository(Appointment).count();
    expect(total).toBe(1);
  });

  it("una reserva pública no puede pisar una cita ya confirmada", async () => {
    const cita = await reservar(CLIENTE_B);
    await citas.confirm(cita.id, NEGOCIO);

    await expect(reservarComoInvitado("Ana")).rejects.toThrow();

    const total = await dataSource.getRepository(Appointment).count();
    expect(total).toBe(1);
  });

  it("permite reservas simultáneas en huecos que no se solapan", async () => {
    const resultados = await Promise.allSettled([
      reservar(CLIENTE_A),
      citas.create(NEGOCIO, {
        professionalId: PROFESIONAL,
        clientId: CLIENTE_B,
        serviceIds: servicioDeUnaHora,
        date: FECHA,
        startTime: "12:00",
      }),
    ]);

    expect(resultados.every((r) => r.status === "fulfilled")).toBe(true);
    expect(await dataSource.getRepository(Appointment).count()).toBe(2);
  });

  it("rechaza una reserva que se solapa parcialmente con otra", async () => {
    await reservar(CLIENTE_A); // 10:00–11:00

    await expect(
      citas.create(NEGOCIO, {
        professionalId: PROFESIONAL,
        clientId: CLIENTE_B,
        serviceIds: servicioDeUnaHora,
        date: FECHA,
        startTime: "10:30",
      })
    ).rejects.toThrow();

    expect(await dataSource.getRepository(Appointment).count()).toBe(1);
  });

  // BS-153: con SERIALIZABLE sobre todas las citas del día, las reservas de
  // profesionales distintos se abortaban entre sí y alguna acababa en 500.
  it("reservas simultáneas con profesionales distintos prosperan todas", async () => {
    const resultados = await Promise.allSettled(
      [PROFESIONAL, ...OTROS_PROFESIONALES].map((professionalId) =>
        citas.create(NEGOCIO, {
          professionalId,
          clientId: CLIENTE_A,
          serviceIds: servicioDeUnaHora,
          date: FECHA,
          startTime: HORA,
        })
      )
    );

    expect(resultados.filter((r) => r.status === "rejected")).toEqual([]);
    expect(await dataSource.getRepository(Appointment).count()).toBe(6);
  });

  // BS-154: el bloqueo y la reserva comprobaban cada uno lo del otro fuera de
  // su transacción, y podían guardarse los dos.
  it("un bloqueo y una reserva simultáneos de la misma franja no entran los dos", async () => {
    for (let vuelta = 0; vuelta < 8; vuelta++) {
      await dataSource.query(
        'TRUNCATE TABLE "appointment_services", "appointments", "blocked_slots" CASCADE'
      );

      await Promise.allSettled([
        reservar(CLIENTE_A),
        bloqueos.create(NEGOCIO, PROFESIONAL, {
          date: FECHA,
          startTime: "09:30",
          endTime: "10:30",
        }),
      ]);

      const citasGuardadas = await dataSource
        .getRepository(Appointment)
        .count();
      const bloqueosGuardados = await dataSource
        .getRepository(BlockedSlot)
        .count();
      expect(citasGuardadas + bloqueosGuardados).toBe(1);
    }
  });
});

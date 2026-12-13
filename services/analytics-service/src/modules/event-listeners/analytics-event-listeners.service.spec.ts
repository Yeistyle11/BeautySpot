import { Test } from "@nestjs/testing";
import { Logger } from "@nestjs/common";
import {
  ProcessedEventsStore,
  ZonaDelNegocioService,
} from "@beautyspot/nest-common";
import { EntityManager } from "typeorm";
import { AnalyticsEventListeners } from "./analytics-event-listeners.service";
import { MetricsService } from "../metrics/metrics.service";
import { NegocioMetricsService } from "../metrics/negocio-metrics.service";

describe("AnalyticsEventListeners", () => {
  let service: AnalyticsEventListeners;
  let mockMetricsService: jest.Mocked<MetricsService>;
  let mockNegocioMetrics: jest.Mocked<NegocioMetricsService>;
  let mockProcessedEvents: jest.Mocked<ProcessedEventsStore>;
  let logSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  /** EntityManager de mentira: aquí sólo se comprueba que llega hasta el servicio. */
  const managerFalso = {} as EntityManager;

  beforeEach(async () => {
    logSpy = jest.spyOn(Logger.prototype, "log").mockImplementation(() => {});
    errorSpy = jest
      .spyOn(Logger.prototype, "error")
      .mockImplementation(() => {});

    mockMetricsService = {
      incrementDailyMetric: jest.fn().mockResolvedValue(undefined),
      incrementProfessionalMetric: jest.fn().mockResolvedValue(undefined),
      setProfessionalRating: jest.fn().mockResolvedValue(undefined),
    } as any;

    mockNegocioMetrics = {
      registrarVisita: jest.fn().mockResolvedValue("nueva"),
      registrarServicios: jest.fn().mockResolvedValue(undefined),
      registrarMinutosVendidos: jest.fn().mockResolvedValue(undefined),
      fijarCapacidadDelDia: jest.fn().mockResolvedValue(undefined),
    } as any;

    // Por defecto el evento es nuevo: se ejecuta el trabajo y se da por aplicado.
    mockProcessedEvents = {
      once: jest
        .fn()
        .mockImplementation(
          async (
            _evento: unknown,
            _handler: string,
            trabajo: (m: EntityManager) => Promise<void>
          ) => {
            await trabajo(managerFalso);
            return true;
          }
        ),
    } as unknown as jest.Mocked<ProcessedEventsStore>;

    const module = await Test.createTestingModule({
      providers: [
        AnalyticsEventListeners,
        { provide: MetricsService, useValue: mockMetricsService },
        { provide: NegocioMetricsService, useValue: mockNegocioMetrics },
        { provide: ProcessedEventsStore, useValue: mockProcessedEvents },
        // El negocio de la prueba vive en Bogotá; aquí se comprueba qué métrica
        // se mueve, no en qué huso se lee la fecha.
        {
          provide: ZonaDelNegocioService,
          useValue: { de: jest.fn().mockResolvedValue("America/Bogota") },
        },
      ],
    }).compile();

    service = module.get<AnalyticsEventListeners>(AnalyticsEventListeners);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe("handleAppointmentCreated", () => {
    it("cuenta la cita en la fecha de la cita, sin tocar los ingresos", async () => {
      const event = {
        eventType: "booking.appointment.created",
        timestamp: new Date(),
        eventId: "evt-1",
        correlationId: "corr-1",
        payload: {
          appointmentId: "apt-123",
          businessId: "biz-123",
          professionalId: "prof-123",
          clientId: "client-123",
          date: "2024-12-25",
          startTime: "10:00",
          endTime: "11:00",
          totalAmount: 50000,
        },
      } as any;

      await service.handleAppointmentCreated(event);

      expect(logSpy).toHaveBeenCalledWith("Cita creada: apt-123");
      expect(mockMetricsService.incrementDailyMetric).toHaveBeenCalledWith(
        "biz-123",
        "2024-12-25",
        { totalAppointments: 1 },
        managerFalso
      );
      expect(
        mockMetricsService.incrementProfessionalMetric
      ).toHaveBeenCalledWith(
        "biz-123",
        "prof-123",
        "2024-12-25",
        { appointments: 1 },
        managerFalso
      );
    });

    // El importe de una cita es una previsión: sumarlo aquí y otra vez al
    // registrar el pago deja el KPI por encima de lo cobrado.
    it("no suma el importe de la cita a los ingresos", async () => {
      const event = {
        eventType: "booking.appointment.created",
        eventId: "evt-1b",
        payload: {
          appointmentId: "apt-124",
          businessId: "biz-124",
          professionalId: "prof-124",
          date: "2024-12-25",
          totalAmount: 50000,
        },
      } as any;

      await service.handleAppointmentCreated(event);

      expect(mockMetricsService.incrementDailyMetric).toHaveBeenCalledWith(
        "biz-124",
        "2024-12-25",
        expect.not.objectContaining({ totalRevenue: expect.anything() }),
        managerFalso
      );
    });

    // Tragarse el fallo daba el mensaje por consumido: la metrica se perdia
    // para siempre y el panel quedaba mintiendo sin saber desde cuando.
    it("registra el fallo y lo relanza, para que el evento acabe en la cola de fallidos", async () => {
      mockMetricsService.incrementDailyMetric.mockRejectedValue(
        new Error("DB error")
      );

      await expect(
        service.handleAppointmentCreated({
          payload: {
            appointmentId: "apt-456",
            businessId: "biz-456",
            totalAmount: 30000,
          },
        } as any)
      ).rejects.toThrow("DB error");

      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining("cita creada"),
        expect.anything()
      );
    });
  });

  describe("handleAppointmentConfirmed", () => {
    // La cita se cuenta al crearse y el ingreso al cobrar: sumar aquí
    // duplicaría ambos en las métricas del profesional.
    it("no mueve ninguna métrica", async () => {
      const event = {
        eventType: "booking.appointment.confirmed",
        timestamp: new Date(),
        eventId: "evt-2",
        correlationId: "corr-2",
        payload: {
          appointmentId: "apt-789",
          businessId: "biz-789",
          professionalId: "prof-789",
          clientId: "client-789",
          date: "2024-12-25",
          startTime: "10:00",
          endTime: "11:00",
          totalAmount: 60000,
        },
      } as any;

      await service.handleAppointmentConfirmed(event);

      expect(mockMetricsService.incrementDailyMetric).not.toHaveBeenCalled();
      expect(
        mockMetricsService.incrementProfessionalMetric
      ).not.toHaveBeenCalled();
    });
  });

  /** Evento de cita completada, con o sin el reparto por servicio. */
  const citaCompletada = (services?: unknown[]) =>
    ({
      eventType: "booking.appointment.completed",
      timestamp: new Date(),
      eventId: "evt-3",
      correlationId: "corr-3",
      payload: {
        appointmentId: "apt-999",
        businessId: "biz-999",
        professionalId: "prof-999",
        clientId: "client-999",
        date: "2024-12-25",
        startTime: "10:00",
        endTime: "11:00",
        totalAmount: 40000,
        pointsEarned: 4000,
        ...(services ? { services } : {}),
      },
    }) as any;

  describe("handleAppointmentCompleted", () => {
    it("cuenta la cita completada y anota el ingreso al profesional", async () => {
      const event = {
        eventType: "booking.appointment.completed",
        timestamp: new Date(),
        eventId: "evt-3",
        correlationId: "corr-3",
        payload: {
          appointmentId: "apt-999",
          businessId: "biz-999",
          professionalId: "prof-999",
          clientId: "client-999",
          date: "2024-12-25",
          startTime: "10:00",
          endTime: "11:00",
          totalAmount: 40000,
          pointsEarned: 4000,
        },
      } as any;

      await service.handleAppointmentCompleted(event);

      expect(mockMetricsService.incrementDailyMetric).toHaveBeenCalledWith(
        "biz-999",
        "2024-12-25",
        { completedAppointments: 1 },
        managerFalso
      );
      expect(
        mockMetricsService.incrementProfessionalMetric
      ).toHaveBeenCalledWith(
        "biz-999",
        "prof-999",
        "2024-12-25",
        { revenue: 40000 },
        managerFalso
      );
    });

    it("cuenta como nuevo al cliente en su primera visita", async () => {
      mockNegocioMetrics.registrarVisita.mockResolvedValue("nueva");

      await service.handleAppointmentCompleted(citaCompletada());

      expect(mockNegocioMetrics.registrarVisita).toHaveBeenCalledWith(
        "biz-999",
        "client-999",
        "2024-12-25",
        40000,
        managerFalso
      );
      expect(mockMetricsService.incrementDailyMetric).toHaveBeenCalledWith(
        "biz-999",
        "2024-12-25",
        { newClients: 1 },
        managerFalso
      );
    });

    it("cuenta como recurrente al cliente que vuelve", async () => {
      mockNegocioMetrics.registrarVisita.mockResolvedValue("recurrente");

      await service.handleAppointmentCompleted(citaCompletada());

      expect(mockMetricsService.incrementDailyMetric).toHaveBeenCalledWith(
        "biz-999",
        "2024-12-25",
        { returningClients: 1 },
        managerFalso
      );
    });

    it("anota los servicios atendidos y sus minutos", async () => {
      await service.handleAppointmentCompleted(
        citaCompletada([
          { serviceId: "svc-1", name: "Corte", price: 30000, duration: 30 },
          { serviceId: "svc-2", name: "Barba", price: 10000, duration: 20 },
        ])
      );

      expect(mockNegocioMetrics.registrarServicios).toHaveBeenCalledWith(
        "biz-999",
        "2024-12-25",
        expect.arrayContaining([
          expect.objectContaining({ serviceId: "svc-1" }),
          expect.objectContaining({ serviceId: "svc-2" }),
        ]),
        managerFalso
      );
      expect(mockNegocioMetrics.registrarMinutosVendidos).toHaveBeenCalledWith(
        "biz-999",
        "prof-999",
        "2024-12-25",
        50,
        managerFalso
      );
    });

    it("un evento sin servicios no rompe el listener", async () => {
      await expect(
        service.handleAppointmentCompleted(citaCompletada())
      ).resolves.toBeUndefined();

      expect(mockNegocioMetrics.registrarServicios).not.toHaveBeenCalled();
      expect(
        mockNegocioMetrics.registrarMinutosVendidos
      ).not.toHaveBeenCalled();
    });
  });

  describe("handleAppointmentCancelled", () => {
    it("cuenta la cancelación en la fecha de la cita", async () => {
      const event = {
        eventType: "booking.appointment.cancelled",
        timestamp: new Date(),
        eventId: "evt-4",
        correlationId: "corr-4",
        payload: {
          appointmentId: "apt-111",
          businessId: "biz-111",
          professionalId: "prof-111",
          clientId: "client-111",
          date: "2024-12-25",
          startTime: "10:00",
          endTime: "11:00",
          totalAmount: 0,
          cancelReason: "No show",
        },
      } as any;

      await service.handleAppointmentCancelled(event);

      expect(mockMetricsService.incrementDailyMetric).toHaveBeenCalledWith(
        "biz-111",
        "2024-12-25",
        { cancelledAppointments: 1 },
        managerFalso
      );
      // La cita del profesional ya se contó al crearse.
      expect(
        mockMetricsService.incrementProfessionalMetric
      ).not.toHaveBeenCalled();
    });
  });

  describe("handleAppointmentNoShowed", () => {
    it("cuenta el no-show en la fecha de la cita", async () => {
      const event = {
        eventType: "booking.appointment.no-showed",
        timestamp: new Date(),
        eventId: "evt-5",
        correlationId: "corr-5",
        payload: {
          appointmentId: "apt-222",
          businessId: "biz-222",
          professionalId: "prof-222",
          clientId: "client-222",
          date: "2024-12-25",
          startTime: "10:00",
          endTime: "11:00",
          totalAmount: 0,
        },
      } as any;

      await service.handleAppointmentNoShowed(event);

      expect(mockMetricsService.incrementDailyMetric).toHaveBeenCalledWith(
        "biz-222",
        "2024-12-25",
        { noShowAppointments: 1 },
        managerFalso
      );
      expect(
        mockMetricsService.incrementProfessionalMetric
      ).not.toHaveBeenCalled();
    });
  });

  describe("handleClientCreated", () => {
    it("el alta de ficha no mueve ninguna métrica", async () => {
      const event = {
        eventType: "core.client.created",
        eventId: "evt-7",
        payload: { clientId: "cli-1", businessId: "biz-333", name: "Ana" },
      } as any;

      await service.handleClientCreated(event);

      expect(mockMetricsService.incrementDailyMetric).not.toHaveBeenCalled();
    });
  });

  describe("handlePaymentRegistered", () => {
    // El cobro suma su importe y cuenta como una venta: el ticket medio se
    // divide por esas ventas, no por las citas atendidas.
    it("debería incrementar totalRevenue y contar la venta", async () => {
      const event = {
        eventType: "payment.payment.registered",
        timestamp: new Date(),
        eventId: "evt-6",
        correlationId: "corr-6",
        payload: {
          paymentId: "pay-123",
          businessId: "biz-333",
          clientId: "client-333",
          amount: 75000,
          method: "card",
        },
      } as any;

      await service.handlePaymentRegistered(event);

      expect(mockMetricsService.incrementDailyMetric).toHaveBeenCalledWith(
        "biz-333",
        expect.any(String),
        { totalRevenue: 75000, ventas: 1 },
        managerFalso
      );
    });

    // Un evento se reentrega, y el consumidor puede volver al dia siguiente:
    // el ingreso pertenece al dia del cobro, no al de su proceso.
    it("suma en el día del cobro aunque se procese más tarde", async () => {
      const event = {
        eventType: "payment.payment.registered",
        timestamp: new Date("2026-08-20T15:00:00.000Z"),
        eventId: "evt-6-bis",
        correlationId: "corr-6",
        payload: {
          paymentId: "pay-124",
          businessId: "biz-333",
          clientId: "client-333",
          amount: 50000,
          method: "CASH",
          date: "2026-08-20",
        },
      } as any;

      await service.handlePaymentRegistered(event);

      expect(mockMetricsService.incrementDailyMetric).toHaveBeenCalledWith(
        "biz-333",
        "2026-08-20",
        { totalRevenue: 50000, ventas: 1 },
        managerFalso
      );
    });

    // Los cobros emitidos antes de que el evento llevara el dia siguen
    // llegando: se fechan con el instante en que se emitieron.
    it("sin día en la carga, se fecha con el instante del evento", async () => {
      const event = {
        eventType: "payment.payment.registered",
        timestamp: new Date("2026-08-20T15:00:00.000Z"),
        eventId: "evt-6-ter",
        correlationId: "corr-6",
        payload: {
          paymentId: "pay-125",
          businessId: "biz-333",
          clientId: "client-333",
          amount: 10000,
          method: "CASH",
        },
      } as any;

      await service.handlePaymentRegistered(event);

      expect(mockMetricsService.incrementDailyMetric).toHaveBeenCalledWith(
        "biz-333",
        "2026-08-20",
        { totalRevenue: 10000, ventas: 1 },
        managerFalso
      );
    });
  });

  describe("handleRefundProcessed", () => {
    const devolucion = (extra: Record<string, unknown> = {}) =>
      ({
        eventType: "payment.refund.processed",
        timestamp: new Date("2026-12-10T15:00:00Z"),
        eventId: "evt-dev",
        correlationId: "pay-1",
        payload: {
          paymentId: "pay-1",
          businessId: "biz-123",
          clientId: "cli-1",
          originalAmount: 100000,
          refundAmount: 40000,
          reason: "Servicio incompleto",
          refundedAt: "2026-12-10T15:00:00Z",
          date: "2026-12-01",
          ...extra,
        },
      }) as any;

    // Un reembolso del 100 % seguía sumando en los ingresos.
    it("resta lo devuelto en el día del cobro, sin descontar la venta", async () => {
      await service.handleRefundProcessed(devolucion());

      expect(mockMetricsService.incrementDailyMetric).toHaveBeenCalledWith(
        "biz-123",
        "2026-12-01",
        { totalRevenue: -40000 },
        managerFalso
      );
    });

    it("sin día en la carga, se fecha con el instante del evento", async () => {
      await service.handleRefundProcessed(devolucion({ date: undefined }));

      expect(mockMetricsService.incrementDailyMetric).toHaveBeenCalledWith(
        "biz-123",
        "2026-12-10",
        { totalRevenue: -40000 },
        managerFalso
      );
    });
  });

  describe("handleAppointmentRescheduled", () => {
    const reagendada = (date: string, previousDate: string) =>
      ({
        eventType: "booking.appointment.rescheduled",
        timestamp: new Date(),
        eventId: "evt-re",
        correlationId: "apt-1",
        payload: {
          appointmentId: "apt-1",
          businessId: "biz-123",
          professionalId: "prof-1",
          clientId: "cli-1",
          date,
          startTime: "10:00",
          previousDate,
          previousStartTime: "15:00",
        },
      }) as any;

    // Una cita movida de día inflaba el viejo y dejaba el nuevo sin ella.
    it("mueve la cita del día viejo al nuevo, para el negocio y el profesional", async () => {
      await service.handleAppointmentRescheduled(
        reagendada("2026-12-20", "2026-12-18")
      );

      const diarias = mockMetricsService.incrementDailyMetric.mock.calls;
      expect(diarias).toEqual([
        ["biz-123", "2026-12-18", { totalAppointments: -1 }, managerFalso],
        ["biz-123", "2026-12-20", { totalAppointments: 1 }, managerFalso],
      ]);
      expect(mockMetricsService.incrementProfessionalMetric.mock.calls).toEqual(
        [
          [
            "biz-123",
            "prof-1",
            "2026-12-18",
            { appointments: -1 },
            managerFalso,
          ],
          [
            "biz-123",
            "prof-1",
            "2026-12-20",
            { appointments: 1 },
            managerFalso,
          ],
        ]
      );
    });

    it("cambiar solo la hora no mueve nada", async () => {
      await service.handleAppointmentRescheduled(
        reagendada("2026-12-18", "2026-12-18")
      );

      expect(mockMetricsService.incrementDailyMetric).not.toHaveBeenCalled();
      expect(mockProcessedEvents.once).not.toHaveBeenCalled();
    });
  });

  describe("handleReviewCreated", () => {
    it("debería setear el rating del profesional (SET absoluto, no increment)", async () => {
      const event = {
        eventType: "marketplace.review.created",
        timestamp: new Date(),
        eventId: "evt-7",
        correlationId: "corr-7",
        payload: {
          reviewId: "rev-123",
          businessId: "biz-444",
          professionalId: "prof-444",
          clientId: "client-444",
          rating: 5,
        },
      } as any;

      await service.handleReviewCreated(event);

      expect(mockMetricsService.setProfessionalRating).toHaveBeenCalledWith(
        "biz-444",
        "prof-444",
        expect.any(String),
        5,
        managerFalso
      );
    });
  });

  describe("handleClientMerged", () => {
    /** El evento de fusión tal como lo publica core. */
    const fusion = {
      eventId: "evt-fusion",
      payload: {
        businessId: "biz-1",
        supervivienteId: "c-buena",
        absorbidoId: "c-duplicada",
      },
    } as never;

    /** Historial agregado de una ficha. */
    const metrica = (extra: Record<string, unknown>) => ({
      visitas: 0,
      gasto: 0,
      primeraVisita: "2026-01-01",
      ultimaVisita: "2026-01-01",
      ...extra,
    });

    let repo: {
      findOne: jest.Mock;
      update: jest.Mock;
      save: jest.Mock;
      delete: jest.Mock;
    };

    beforeEach(() => {
      repo = {
        findOne: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
        save: jest.fn().mockResolvedValue(undefined),
        delete: jest.fn().mockResolvedValue({ affected: 1 }),
      };
      (managerFalso as unknown as { getRepository: unknown }).getRepository =
        () => repo;
    });

    // La tabla tiene una fila por cliente y negocio: reasignar sin mas
    // chocaria con el unico, y sumar dos veces inflaria las visitas.
    it("suma las dos filas en la del superviviente", async () => {
      repo.findOne
        .mockResolvedValueOnce(
          metrica({
            visitas: 3,
            gasto: 150000,
            primeraVisita: "2026-03-01",
            ultimaVisita: "2026-08-01",
          })
        )
        .mockResolvedValueOnce(
          metrica({
            visitas: 2,
            gasto: 80000,
            primeraVisita: "2026-01-15",
            ultimaVisita: "2026-09-01",
          })
        );

      await service.handleClientMerged(fusion);

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          visitas: 5,
          gasto: 230000,
          // La primera visita de las dos, y la ultima de las dos.
          primeraVisita: "2026-01-15",
          ultimaVisita: "2026-09-01",
        })
      );
      expect(repo.delete).toHaveBeenCalledWith({
        businessId: "biz-1",
        clientId: "c-duplicada",
      });
    });

    it("si la buena no tenía historial, se reasigna el de la otra", async () => {
      repo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(metrica({ visitas: 2 }));

      await service.handleClientMerged(fusion);

      expect(repo.update).toHaveBeenCalledWith(
        { businessId: "biz-1", clientId: "c-duplicada" },
        { clientId: "c-buena" }
      );
      expect(repo.save).not.toHaveBeenCalled();
    });

    it("sin historial de la absorbida no hay nada que mover", async () => {
      await service.handleClientMerged(fusion);

      expect(repo.save).not.toHaveBeenCalled();
      expect(repo.update).not.toHaveBeenCalled();
    });
  });
});

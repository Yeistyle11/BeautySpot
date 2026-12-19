import { Repository } from "typeorm";
import {
  FichasDelUsuarioService,
  InternalHttpClient,
} from "@beautyspot/nest-common";
import { AppointmentStatus } from "@beautyspot/shared-types";
import { Appointment } from "../../entities/appointment.entity";
import { ContratosInternosDeCitasService } from "./contratos-internos.service";

describe("ContratosInternosDeCitasService", () => {
  let contratos: ContratosInternosDeCitasService;
  let mockApptRepo: jest.Mocked<Repository<Appointment>>;
  let mockHttp: { pedir: jest.Mock };

  const mockAppointment = {
    id: "appt-123",
    businessId: "business-123",
    clientId: "client-123",
    professionalId: "prof-123",
    totalAmount: 50000,
    status: AppointmentStatus.PENDING,
    appointmentServices: [],
    generateId: () => {},
  } as unknown as Appointment;

  beforeEach(() => {
    mockApptRepo = {
      findOne: jest.fn(),
      count: jest.fn(),
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<Appointment>>;
    mockHttp = { pedir: jest.fn() };
    contratos = new ContratosInternosDeCitasService(
      mockApptRepo,
      // Resolutor real de las fichas del usuario sobre el core simulado.
      new FichasDelUsuarioService(mockHttp as unknown as InternalHttpClient)
    );
  });

  describe("professionalHasHistory", () => {
    it("cuenta las citas del profesional, totales y atendidas", async () => {
      mockApptRepo.count.mockResolvedValueOnce(4).mockResolvedValueOnce(3);

      await expect(
        contratos.professionalHasHistory("prof-123", "business-123")
      ).resolves.toEqual({
        hasHistory: true,
        totalAppointments: 4,
        completedAppointments: 3,
      });
      expect(mockApptRepo.count).toHaveBeenLastCalledWith({
        where: {
          professionalId: "prof-123",
          businessId: "business-123",
          status: AppointmentStatus.COMPLETED,
        },
      });
    });

    it("sin citas no tiene historial", async () => {
      mockApptRepo.count.mockResolvedValue(0);

      await expect(
        contratos.professionalHasHistory("prof-123", "business-123")
      ).resolves.toMatchObject({ hasHistory: false });
    });
  });

  describe("datosDeCobro", () => {
    it("devuelve el importe, el estado y el cliente de la cita", async () => {
      mockApptRepo.findOne.mockResolvedValue({
        ...mockAppointment,
        appointmentServices: [],
      } as never);

      await expect(
        contratos.datosDeCobro("appt-123", "business-123")
      ).resolves.toEqual({
        clientId: "client-123",
        totalAmount: 50000,
        status: AppointmentStatus.PENDING,
        services: [],
      });
    });

    // El recibo del cobro dice qué se pagó, y payment solo guarda el importe.
    it("devuelve los servicios de la cita", async () => {
      mockApptRepo.findOne.mockResolvedValue({
        ...mockAppointment,
        appointmentServices: [
          {
            serviceId: "serv-1",
            serviceName: "Corte",
            price: "30000",
            duration: 30,
          },
        ],
      } as never);

      await expect(
        contratos.datosDeCobro("appt-123", "business-123")
      ).resolves.toMatchObject({
        services: [
          { serviceId: "serv-1", name: "Corte", price: 30000, duration: 30 },
        ],
      });
    });

    it("devuelve null para una cita de otro negocio", async () => {
      mockApptRepo.findOne.mockResolvedValue(null);

      await expect(
        contratos.datosDeCobro("appt-123", "business-123")
      ).resolves.toBeNull();
      expect(mockApptRepo.findOne).toHaveBeenCalledWith({
        where: { id: "appt-123", businessId: "business-123" },
        relations: { appointmentServices: true },
      });
    });
  });

  describe("citaReseñablePor", () => {
    const completada: Appointment = {
      ...mockAppointment,
      clientId: "ficha-a",
      professionalId: "prof-123",
      status: AppointmentStatus.COMPLETED,
      appointmentServices: [{ serviceName: "Corte" } as never],
      generateId: () => {},
    };

    it("acepta una cita completada del propio usuario", async () => {
      mockApptRepo.findOne.mockResolvedValue(completada);
      mockHttp.pedir.mockResolvedValue([{ id: "ficha-a" }]);

      await expect(
        contratos.citaReseñablePor("appt-1", "user-1", "business-123")
      ).resolves.toMatchObject({ resenable: true });
    });

    // El marketplace los usa para no fiarse del cuerpo de la resena.
    it("devuelve el profesional y los servicios atendidos", async () => {
      mockApptRepo.findOne.mockResolvedValue(completada);
      mockHttp.pedir.mockResolvedValue([{ id: "ficha-a" }]);

      await expect(
        contratos.citaReseñablePor("appt-1", "user-1", "business-123")
      ).resolves.toEqual({
        resenable: true,
        professionalId: "prof-123",
        servicios: ["Corte"],
      });
    });

    it("no filtra el profesional de una cita que no es del usuario", async () => {
      mockApptRepo.findOne.mockResolvedValue(completada);
      mockHttp.pedir.mockResolvedValue([{ id: "ficha-de-otro" }]);

      await expect(
        contratos.citaReseñablePor("appt-1", "user-1", "business-123")
      ).resolves.toEqual({ resenable: false });
    });

    it("rechaza una cita de otro usuario", async () => {
      mockApptRepo.findOne.mockResolvedValue(completada);
      mockHttp.pedir.mockResolvedValue([{ id: "ficha-de-otro" }]);

      await expect(
        contratos.citaReseñablePor("appt-1", "user-1", "business-123")
      ).resolves.toEqual({ resenable: false });
    });

    it("rechaza una cita que aún no se ha atendido", async () => {
      mockApptRepo.findOne.mockResolvedValue({
        ...completada,
        status: AppointmentStatus.CONFIRMED,
      } as Appointment);

      await expect(
        contratos.citaReseñablePor("appt-1", "user-1", "business-123")
      ).resolves.toEqual({ resenable: false });
    });

    it("rechaza una cita inexistente o de otro negocio", async () => {
      mockApptRepo.findOne.mockResolvedValue(null);

      await expect(
        contratos.citaReseñablePor("inventada", "user-1", "business-123")
      ).resolves.toEqual({ resenable: false });
      // La búsqueda va acotada al negocio que dice la reseña.
      expect(mockApptRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "inventada", businessId: "business-123" },
        })
      );
    });
  });

  describe("clientIdsAtendidosPor", () => {
    /** Deja el constructor de consultas devolviendo esas filas agrupadas. */
    function conFilas(clientIds: string[]) {
      const getRawMany = jest
        .fn()
        .mockResolvedValue(clientIds.map((clientId) => ({ clientId })));
      const qb: any = {
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        groupBy: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        getRawMany,
      };
      (mockApptRepo.createQueryBuilder as jest.Mock).mockReturnValue(qb);
      return qb;
    }

    it("devuelve los clientes del profesional en ese negocio", async () => {
      const qb = conFilas(["client-1", "client-2"]);

      const resultado = await contratos.clientIdsAtendidosPor(
        "prof-123",
        "business-123"
      );

      expect(resultado).toEqual({
        clientIds: ["client-1", "client-2"],
        truncado: false,
      });
      expect(qb.where).toHaveBeenCalledWith(
        "a.professional_id = :professionalId",
        { professionalId: "prof-123" }
      );
      expect(qb.andWhere).toHaveBeenCalledWith("a.business_id = :businessId", {
        businessId: "business-123",
      });
    });

    // Reservar y cancelar no crea relación con la ficha; si contara, bastaría
    // eso para adoptar un cliente ajeno.
    it("deja fuera las citas canceladas", async () => {
      const qb = conFilas([]);

      await contratos.clientIdsAtendidosPor("prof-123", "business-123");

      expect(qb.andWhere).toHaveBeenCalledWith("a.status != :cancelada", {
        cancelada: AppointmentStatus.CANCELLED,
      });
    });

    it("agrupa por cliente y ordena por la cita más reciente", async () => {
      const qb = conFilas([]);

      await contratos.clientIdsAtendidosPor("prof-123", "business-123");

      expect(qb.groupBy).toHaveBeenCalledWith("a.client_id");
      expect(qb.orderBy).toHaveBeenCalledWith("MAX(a.date)", "DESC");
    });

    it("avisa de que hay más clientes de los que caben", async () => {
      const qb = conFilas(["client-1", "client-2", "client-3"]);

      const resultado = await contratos.clientIdsAtendidosPor(
        "prof-123",
        "business-123",
        2
      );

      expect(resultado).toEqual({
        clientIds: ["client-1", "client-2"],
        truncado: true,
      });
      // Se pide uno de más justo para poder decirlo.
      expect(qb.limit).toHaveBeenCalledWith(3);
    });

    it("devuelve la lista vacía si no ha atendido a nadie", async () => {
      conFilas([]);

      const resultado = await contratos.clientIdsAtendidosPor(
        "prof-123",
        "business-123"
      );

      expect(resultado).toEqual({ clientIds: [], truncado: false });
    });
  });
});

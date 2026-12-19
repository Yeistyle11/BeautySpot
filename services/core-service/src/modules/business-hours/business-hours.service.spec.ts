import { Test, TestingModule } from "@nestjs/testing";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { getRepositoryToken } from "@nestjs/typeorm";
import { OutboxService } from "@beautyspot/nest-common";
import { EventNames } from "@beautyspot/event-types";
import { DataSource, Repository } from "typeorm";
import { BusinessHoursService } from "./business-hours.service";
import { BusinessHours } from "../../entities/business-hours.entity";

describe("BusinessHoursService", () => {
  let service: BusinessHoursService;
  let mockRepo: jest.Mocked<Repository<BusinessHours>>;
  let mockOutbox: { enqueue: jest.Mock };

  const mockHours: BusinessHours = {
    id: "hours-123",
    businessId: "business-123",
    branchId: "branch-123",
    dayOfWeek: 1,
    openTime: "09:00",
    closeTime: "18:00",
    active: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    business: {} as any,
    generateId: () => {},
  };

  beforeEach(async () => {
    mockRepo = {
      find: jest.fn(),
      create: jest.fn().mockReturnValue(mockHours),
      save: jest.fn(),
      remove: jest.fn(),
      // El reemplazo borra por criterio dentro de la transacción.
      delete: jest.fn().mockResolvedValue({ affected: 0 }),
      update: jest.fn(),
      findOne: jest.fn(),
    } as any;

    mockOutbox = { enqueue: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BusinessHoursService,
        {
          provide: getRepositoryToken(BusinessHours),
          useValue: mockRepo,
        },
        // La transacción entrega el mismo repositorio simulado del test.
        {
          provide: DataSource,
          useValue: {
            transaction: jest.fn((cb: (m: unknown) => unknown) =>
              cb({ getRepository: jest.fn().mockReturnValue(mockRepo) })
            ),
          },
        },
        { provide: OutboxService, useValue: mockOutbox },
      ],
    }).compile();

    service = module.get<BusinessHoursService>(BusinessHoursService);
  });

  describe("findByBusiness", () => {
    it("debería retornar todos los horarios del negocio", async () => {
      mockRepo.find.mockResolvedValue([mockHours]);

      const result = await service.findByBusiness("business-123");

      expect(mockRepo.find).toHaveBeenCalledWith({
        where: { businessId: "business-123" },
        order: { dayOfWeek: "ASC", openTime: "ASC" },
      });
      expect(result).toEqual([mockHours]);
    });

    it("debería filtrar por sucursal cuando se proporciona branchId", async () => {
      mockRepo.find.mockResolvedValue([mockHours]);

      const result = await service.findByBusiness("business-123", "branch-123");

      expect(mockRepo.find).toHaveBeenCalledWith({
        where: { businessId: "business-123", branchId: "branch-123" },
        order: { dayOfWeek: "ASC", openTime: "ASC" },
      });
      expect(result).toEqual([mockHours]);
    });

    it("debería retornar array vacío si no hay horarios", async () => {
      mockRepo.find.mockResolvedValue([]);

      const result = await service.findByBusiness("business-123");

      expect(result).toEqual([]);
      expect(result).toHaveLength(0);
    });
  });

  describe("batchUpsert", () => {
    // Booking tiene la apertura cacheada: sin el aviso seguiria ofreciendo las
    // horas viejas hasta que caducara.
    it("anuncia el cambio de apertura en la misma escritura", async () => {
      mockRepo.find.mockResolvedValue([]);
      mockRepo.create.mockReturnValue(mockHours);
      mockRepo.save.mockImplementation((e: any) => Promise.resolve(e));

      await service.batchUpsert("business-123", [
        { dayOfWeek: 1, openTime: "09:00", closeTime: "18:00" },
      ]);

      expect(mockOutbox.enqueue).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          eventType: EventNames.CORE_BUSINESS_HOURS_UPDATED,
          payload: { businessId: "business-123" },
        })
      );
    });

    it("debería crear nuevos horarios cuando no existen existentes", async () => {
      const items = [
        { dayOfWeek: 1, openTime: "09:00", closeTime: "18:00" },
        { dayOfWeek: 2, openTime: "09:00", closeTime: "18:00" },
      ];

      mockRepo.find.mockResolvedValue([]);
      mockRepo.create.mockReturnValue(mockHours);
      mockRepo.save.mockImplementation((entities: any) =>
        Promise.resolve(entities)
      );

      const result = await service.batchUpsert("business-123", items);

      expect(mockRepo.delete).toHaveBeenCalledWith({
        businessId: "business-123",
      });
      expect(mockRepo.save).toHaveBeenCalled();
      expect(result).toHaveLength(2);
    });

    it("debería reemplazar horarios existentes", async () => {
      const existingHours = [mockHours];
      const newItems = [
        { dayOfWeek: 1, openTime: "10:00", closeTime: "19:00" },
      ];

      const newHours = {
        ...mockHours,
        openTime: "10:00",
        closeTime: "19:00",
      } as any;

      mockRepo.find.mockResolvedValue(existingHours);
      mockRepo.create.mockReturnValue(newHours);
      mockRepo.save.mockImplementation((entities: any) =>
        Promise.resolve(entities)
      );

      const result = await service.batchUpsert("business-123", newItems);

      // Se borra por criterio dentro de la transacción, sin cargar antes las
      // filas: si algo falla entre medias, no queda el negocio sin horario.
      expect(mockRepo.delete).toHaveBeenCalledWith({
        businessId: "business-123",
      });
      expect(mockRepo.create).toHaveBeenCalledWith({
        businessId: "business-123",
        branchId: undefined,
        dayOfWeek: 1,
        openTime: "10:00",
        closeTime: "19:00",
        active: true,
      });
      expect(result).toHaveLength(1);
    });

    it("debería manejar branchId en los horarios", async () => {
      const items = [
        {
          branchId: "branch-123",
          dayOfWeek: 1,
          openTime: "09:00",
          closeTime: "18:00",
        },
      ];

      mockRepo.find.mockResolvedValue([]);
      mockRepo.create.mockReturnValue(mockHours);
      mockRepo.save.mockImplementation((entities: any) =>
        Promise.resolve(entities)
      );

      await service.batchUpsert("business-123", items);

      expect(mockRepo.create).toHaveBeenCalledWith({
        businessId: "business-123",
        branchId: "branch-123",
        dayOfWeek: 1,
        openTime: "09:00",
        closeTime: "18:00",
        active: true,
      });
    });

    it("debería respetar el valor de active", async () => {
      const items = [
        { dayOfWeek: 1, openTime: "09:00", closeTime: "18:00", active: false },
      ];

      mockRepo.find.mockResolvedValue([]);
      mockRepo.create.mockReturnValue(mockHours);
      mockRepo.save.mockImplementation((entities: any) =>
        Promise.resolve(entities)
      );

      await service.batchUpsert("business-123", items);

      expect(mockRepo.create).toHaveBeenCalledWith({
        businessId: "business-123",
        branchId: undefined,
        dayOfWeek: 1,
        openTime: "09:00",
        closeTime: "18:00",
        active: false,
      });
    });

    it("debería usar active: true por defecto", async () => {
      const items = [{ dayOfWeek: 1, openTime: "09:00", closeTime: "18:00" }];

      mockRepo.find.mockResolvedValue([]);
      mockRepo.create.mockReturnValue(mockHours);
      mockRepo.save.mockImplementation((entities: any) =>
        Promise.resolve(entities)
      );

      await service.batchUpsert("business-123", items);

      expect(mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ active: true })
      );
    });
  });

  describe("validación de los tramos", () => {
    beforeEach(() => {
      mockRepo.save.mockImplementation((entities: any) =>
        Promise.resolve(entities)
      );
    });

    /** Intenta guardar esos tramos para el negocio de la prueba. */
    const guardar = (items: Partial<BusinessHours>[]) =>
      service.batchUpsert("business-123", items);

    it("acepta dos tramos del mismo día que no se pisan", async () => {
      await expect(
        guardar([
          { dayOfWeek: 3, openTime: "09:00", closeTime: "13:00" },
          { dayOfWeek: 3, openTime: "15:00", closeTime: "19:00" },
        ])
      ).resolves.toBeDefined();
    });

    it("rechaza dos tramos del mismo día que se solapan", async () => {
      await expect(
        guardar([
          { dayOfWeek: 3, openTime: "09:00", closeTime: "14:00" },
          { dayOfWeek: 3, openTime: "13:00", closeTime: "19:00" },
        ])
      ).rejects.toThrow(BadRequestException);
    });

    // Cada sede lleva su horario: el mismo tramo en dos sedes no es solape.
    it("permite el mismo tramo en sedes distintas", async () => {
      await expect(
        guardar([
          {
            branchId: "sede-a",
            dayOfWeek: 3,
            openTime: "09:00",
            closeTime: "19:00",
          },
          {
            branchId: "sede-b",
            dayOfWeek: 3,
            openTime: "09:00",
            closeTime: "19:00",
          },
        ])
      ).resolves.toBeDefined();
    });

    // El cierre se escribe como lo marca el reloj: venir antes que la apertura
    // lo situa en el dia siguiente.
    it("acepta cerrar de madrugada", async () => {
      await expect(
        guardar([{ dayOfWeek: 3, openTime: "20:00", closeTime: "02:00" }])
      ).resolves.toBeDefined();
    });

    it("acepta el día completo de 00:00 a 24:00", async () => {
      await expect(
        guardar([{ dayOfWeek: 3, openTime: "00:00", closeTime: "24:00" }])
      ).resolves.toBeDefined();
    });

    // Sin tope, un 19:00-09:00 tecleado por error pasaría como jornada de
    // catorce horas en vez de como lo que es.
    it("rechaza un cierre de madrugada pasado el tope", async () => {
      await expect(
        guardar([{ dayOfWeek: 3, openTime: "19:00", closeTime: "09:00" }])
      ).rejects.toThrow(BadRequestException);
    });

    it("rechaza un tramo que no dura nada", async () => {
      await expect(
        guardar([{ dayOfWeek: 3, openTime: "09:00", closeTime: "09:00" }])
      ).rejects.toThrow(BadRequestException);
    });

    it.each(["9:0", "25:00", "abc"])("rechaza la hora %s", async (hora) => {
      await expect(
        guardar([{ dayOfWeek: 3, openTime: hora, closeTime: "19:00" }])
      ).rejects.toThrow(BadRequestException);
    });

    it("rechaza un cierre por encima de las 24:00", async () => {
      await expect(
        guardar([{ dayOfWeek: 3, openTime: "20:00", closeTime: "26:00" }])
      ).rejects.toThrow(BadRequestException);
    });

    // Con la hora de reloj a secas, 20:00-02:00 se compararía al revés y el
    // solape con el tramo de la tarde pasaría desapercibido.
    it("ve el solape de un tramo de noche con otro de la tarde", async () => {
      await expect(
        guardar([
          { dayOfWeek: 3, openTime: "20:00", closeTime: "02:00" },
          { dayOfWeek: 3, openTime: "21:00", closeTime: "23:00" },
        ])
      ).rejects.toThrow(BadRequestException);
    });

    it("no borra el horario existente si la validación falla", async () => {
      await expect(
        guardar([{ dayOfWeek: 3, openTime: "19:00", closeTime: "09:00" }])
      ).rejects.toThrow();

      expect(mockRepo.delete).not.toHaveBeenCalled();
    });
  });

  describe("updateOne", () => {
    it("debería actualizar un horario individual", async () => {
      const updateData = {
        openTime: "10:00",
        closeTime: "20:00",
      };

      const updatedHours = { ...mockHours, ...updateData } as any;

      mockRepo.update.mockResolvedValue({ affected: 1 } as any);
      mockRepo.findOne.mockResolvedValue(updatedHours);

      const result = await service.updateOne(
        "hours-123",
        "business-123",
        updateData
      );

      expect(mockRepo.update).toHaveBeenCalledWith(
        { id: "hours-123", businessId: "business-123" },
        updateData
      );
      expect(mockRepo.findOne).toHaveBeenCalledWith({
        where: { id: "hours-123", businessId: "business-123" },
      });
      expect(result.openTime).toBe("10:00");
      expect(result.closeTime).toBe("20:00");
    });

    it("debería lanzar error cuando el horario no existe", async () => {
      mockRepo.update.mockResolvedValue({ affected: 0 } as any);
      mockRepo.findOne.mockResolvedValue(null);

      await expect(
        service.updateOne("non-existent", "business-123", { openTime: "10:00" })
      ).rejects.toThrow(NotFoundException);
    });

    it("debería manejar actualización de active", async () => {
      const updateData = { active: false };

      const updatedHours = { ...mockHours, active: false } as any;

      mockRepo.update.mockResolvedValue({ affected: 1 } as any);
      mockRepo.findOne.mockResolvedValue(updatedHours);

      const result = await service.updateOne(
        "hours-123",
        "business-123",
        updateData
      );

      expect(result.active).toBe(false);
    });
  });

  describe("configuración", () => {
    it("debería ser instanciable correctamente", () => {
      expect(service).toBeInstanceOf(BusinessHoursService);
    });

    it("debería tener los métodos necesarios", () => {
      expect(typeof service.findByBusiness).toBe("function");
      expect(typeof service.batchUpsert).toBe("function");
      expect(typeof service.updateOne).toBe("function");
    });
  });
});

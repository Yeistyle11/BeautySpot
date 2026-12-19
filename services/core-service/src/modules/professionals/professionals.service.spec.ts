import { Test, TestingModule } from "@nestjs/testing";
import { DataSource, Repository } from "typeorm";
import { OutboxService } from "@beautyspot/nest-common";
import { getRepositoryToken } from "@nestjs/typeorm";
import { ProfessionalsService } from "./professionals.service";
import { CategoriesService } from "../categories/categories.service";
import { Professional } from "../../entities/professional.entity";
import { ProfessionalService } from "../../entities/professional-service.entity";
import { Service } from "../../entities/service.entity";
import {
  ConflictException,
  NotFoundException,
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { InternalHttpClient } from "@beautyspot/nest-common";
import { ImagesService } from "../images/images.service";

describe("ProfessionalsService", () => {
  let service: ProfessionalsService;
  const mockImages = { descartar: jest.fn().mockResolvedValue(undefined) };
  let mockRepo: jest.Mocked<Repository<Professional>>;
  let mockPsRepo: jest.Mocked<Repository<ProfessionalService>>;
  let mockServiceRepo: jest.Mocked<Repository<Service>>;
  let mockHttp: { pedir: jest.Mock };
  let mockOutboxSpec: { enqueue: jest.Mock };

  const mockProfessional: Professional = {
    id: "prof-123",
    businessId: "business-123",
    branchId: "branch-123",
    userId: "user-123",
    name: "John Doe",
    photo: "",
    bio: "Experienced professional",
    category: "Professional",
    specialties: ["Haircut", "Beard Trim"],
    yearsExp: 5,
    rating: 4.5,
    totalReviews: 100,
    portfolio: [],
    active: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    business: {} as any,
    branch: {} as any,
    categoryRef: {} as any,
    categoryId: undefined as any,
    generateId: () => {},
  };

  const mockProfessionalService: ProfessionalService = {
    id: "ps-123",
    professionalId: "prof-123",
    serviceId: "service-123",
    customPrice: 50000,
    customDuration: 60,
    createdAt: new Date(),
    updatedAt: new Date(),
    professional: {} as any,
    service: {} as any,
    generateId: () => {},
  };

  beforeEach(async () => {
    // Cliente interno simulado: por defecto, sin historial de citas.
    mockHttp = {
      pedir: jest.fn().mockResolvedValue({
        hasHistory: false,
        totalAppointments: 0,
        completedAppointments: 0,
      }),
    };

    mockRepo = {
      create: jest.fn(),
      save: jest.fn(),
      findOne: jest.fn(),
      find: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    } as any;

    mockPsRepo = {
      create: jest.fn(),
      save: jest.fn(),
      find: jest.fn(),
      findOne: jest.fn().mockResolvedValue(null),
      delete: jest.fn(),
    } as any;

    // Por defecto el servicio es del negocio; los tests que prueban lo
    // contrario lo dicen.
    mockServiceRepo = { exists: jest.fn().mockResolvedValue(true) } as any;

    mockOutboxSpec = { enqueue: jest.fn().mockResolvedValue(undefined) };
    const mockDataSourceSpec = {
      // La transacción entrega el mismo repositorio simulado del test.
      transaction: jest.fn((cb) =>
        cb({ getRepository: jest.fn().mockReturnValue(mockRepo) })
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        { provide: DataSource, useValue: mockDataSourceSpec },
        { provide: OutboxService, useValue: mockOutboxSpec },
        { provide: ImagesService, useValue: mockImages },
        ProfessionalsService,
        {
          provide: getRepositoryToken(Professional),
          useValue: mockRepo,
        },
        {
          provide: getRepositoryToken(ProfessionalService),
          useValue: mockPsRepo,
        },
        {
          // Servicio del negocio: la asignación comprueba que existe ahí.
          provide: getRepositoryToken(Service),
          useValue: mockServiceRepo,
        },
        {
          // Categoría válida del negocio: findById devuelve sin lanzar.
          provide: CategoriesService,
          useValue: { findById: jest.fn().mockResolvedValue({ id: "cat-1" }) },
        },
        {
          provide: InternalHttpClient,
          useValue: mockHttp,
        },
      ],
    }).compile();

    service = module.get<ProfessionalsService>(ProfessionalsService);
  });

  describe("create", () => {
    it("debería crear un profesional exitosamente", async () => {
      const data = {
        name: "John Doe",
        category: "Professional",
      };

      mockRepo.create.mockReturnValue(mockProfessional);
      mockRepo.save.mockResolvedValue(mockProfessional);

      const result = await service.create("business-123", data);

      expect(mockRepo.create).toHaveBeenCalledWith({
        ...data,
        businessId: "business-123",
      });
      expect(mockRepo.save).toHaveBeenCalledWith(mockProfessional);
      expect(result).toEqual(mockProfessional);
    });

    it("debería propagar errores del repositorio", async () => {
      mockRepo.save.mockRejectedValue(new Error("Database error"));

      await expect(service.create("business-123", {})).rejects.toThrow(
        "Database error"
      );
    });
  });

  describe("findByBusiness", () => {
    it("debería retornar todos los profesionales activos del negocio", async () => {
      mockRepo.find.mockResolvedValue([mockProfessional]);

      const result = await service.findByBusiness("business-123");

      expect(mockRepo.find).toHaveBeenCalledWith({
        where: { businessId: "business-123", active: true },
        order: { createdAt: "ASC" },
      });
      expect(result).toEqual([mockProfessional]);
    });

    it("debería retornar todos los profesionales (incluyendo inactivos)", async () => {
      const inactiveProfessional = {
        ...mockProfessional,
        id: "prof-456",
        active: false,
      } as any;

      mockRepo.find.mockResolvedValue([mockProfessional, inactiveProfessional]);

      const result = await service.findByBusiness("business-123", false);

      expect(mockRepo.find).toHaveBeenCalledWith({
        where: { businessId: "business-123" },
        order: { createdAt: "ASC" },
      });
      expect(result).toHaveLength(2);
    });

    it("debería retornar array vacío si no hay profesionales", async () => {
      mockRepo.find.mockResolvedValue([]);

      const result = await service.findByBusiness("business-123");

      expect(result).toEqual([]);
      expect(result).toHaveLength(0);
    });
  });

  describe("findById", () => {
    it("debería retornar el profesional cuando existe", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessional);

      const result = await service.findById("prof-123", "business-123");

      expect(mockRepo.findOne).toHaveBeenCalledWith({
        where: { id: "prof-123", businessId: "business-123" },
      });
      expect(result).toEqual(mockProfessional);
    });

    it("debería lanzar NotFoundException cuando el profesional no existe", async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(
        service.findById("non-existent", "business-123")
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.findById("non-existent", "business-123")
      ).rejects.toThrow("Profesional no encontrado");
    });
  });

  describe("update", () => {
    it("debería actualizar el profesional correctamente", async () => {
      const updateData = {
        name: "Jane Doe",
        category: "Estilista",
      };

      const updatedProfessional = { ...mockProfessional, ...updateData } as any;

      mockRepo.findOne.mockResolvedValue(updatedProfessional);
      mockRepo.update.mockResolvedValue({ affected: 1 } as any);

      const result = await service.update(
        "prof-123",
        "business-123",
        updateData
      );

      expect(mockRepo.update).toHaveBeenCalledWith(
        { id: "prof-123", businessId: "business-123" },
        updateData
      );
      expect(mockRepo.findOne).toHaveBeenCalled();
      expect(result.name).toBe("Jane Doe");
      expect(result.category).toBe("Estilista");
    });

    it("debería manejar actualización parcial", async () => {
      const updateData = { specialties: ["Haircut", "Beard", "Color"] };

      const updatedProfessional = {
        ...mockProfessional,
        specialties: ["Haircut", "Beard", "Color"],
      } as any;

      mockRepo.findOne.mockResolvedValue(updatedProfessional);
      mockRepo.update.mockResolvedValue({ affected: 1 } as any);

      const result = await service.update(
        "prof-123",
        "business-123",
        updateData
      );

      expect(mockRepo.update).toHaveBeenCalledWith(
        { id: "prof-123", businessId: "business-123" },
        updateData
      );
      expect(result.specialties).toEqual(["Haircut", "Beard", "Color"]);
    });

    it("responde 409 y no escribe si otra persona guardó después", async () => {
      mockRepo.findOne.mockResolvedValue({
        ...mockProfessional,
        updatedAt: new Date("2026-12-19T10:05:00Z"),
      } as any);

      await expect(
        service.update(
          "prof-123",
          "business-123",
          { name: "Jane Doe" },
          new Date("2026-12-19T10:00:00Z")
        )
      ).rejects.toThrow(ConflictException);
      expect(mockRepo.update).not.toHaveBeenCalled();
    });

    it("bloquea la fila y escribe si la versión coincide", async () => {
      const version = new Date("2026-12-19T10:00:00Z");
      mockRepo.findOne.mockResolvedValue({
        ...mockProfessional,
        updatedAt: version,
      } as any);
      mockRepo.update.mockResolvedValue({ affected: 1 } as any);

      await service.update(
        "prof-123",
        "business-123",
        { name: "Jane Doe" },
        version
      );

      expect(mockRepo.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ lock: { mode: "pessimistic_write" } })
      );
      expect(mockRepo.update).toHaveBeenCalled();
    });
  });

  describe("assignService", () => {
    it("debería asignar un servicio al profesional", async () => {
      const data = {
        customPrice: 60000,
        customDuration: 45,
      };

      mockRepo.findOne.mockResolvedValue(mockProfessional);
      mockPsRepo.create.mockReturnValue(mockProfessionalService);
      mockPsRepo.save.mockResolvedValue(mockProfessionalService);

      const result = await service.assignService(
        "prof-123",
        "service-123",
        "business-123",
        data.customPrice,
        data.customDuration
      );

      expect(mockPsRepo.create).toHaveBeenCalledWith({
        professionalId: "prof-123",
        serviceId: "service-123",
        customPrice: 60000,
        customDuration: 45,
      });
      expect(mockPsRepo.save).toHaveBeenCalledWith(mockProfessionalService);
      expect(result).toEqual(mockProfessionalService);
    });

    // Sin esta comprobación se le podía asignar a un profesional un servicio
    // del catálogo de otro negocio.
    it("rechaza un servicio que no es del negocio", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessional);
      mockServiceRepo.exists.mockResolvedValue(false);

      await expect(
        service.assignService("prof-123", "service-ajeno", "business-123")
      ).rejects.toThrow(NotFoundException);
      expect(mockPsRepo.save).not.toHaveBeenCalled();
    });

    it("comprueba el servicio dentro del negocio del llamante", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessional);
      mockPsRepo.create.mockReturnValue(mockProfessionalService);
      mockPsRepo.save.mockResolvedValue(mockProfessionalService);

      await service.assignService("prof-123", "service-123", "business-123");

      expect(mockServiceRepo.exists).toHaveBeenCalledWith({
        where: { id: "service-123", businessId: "business-123" },
      });
    });

    it("debería asignar un servicio sin precio personalizado", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessional);
      mockPsRepo.create.mockReturnValue(mockProfessionalService);
      mockPsRepo.save.mockResolvedValue(mockProfessionalService);

      await service.assignService("prof-123", "service-123", "business-123");

      // Nulos y no `undefined`: cobrar lo del catálogo se expresa vaciando la
      // tarifa propia, y `undefined` dejaría la que hubiera.
      expect(mockPsRepo.create).toHaveBeenCalledWith({
        professionalId: "prof-123",
        serviceId: "service-123",
        customPrice: null,
        customDuration: null,
      });
    });

    // Cambiar la tarifa de un servicio ya asignado es lo habitual, y crear
    // otra fila chocaba con el único (profesional, servicio).
    it("cambia la tarifa del servicio que ya tenía asignado", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessional);
      mockPsRepo.findOne.mockResolvedValue({
        ...mockProfessionalService,
        id: "ps-1",
        customPrice: 60000,
        customDuration: 45,
        generateId: () => {},
      } as ProfessionalService);
      mockPsRepo.create.mockReturnValue(mockProfessionalService);
      mockPsRepo.save.mockResolvedValue(mockProfessionalService);

      await service.assignService(
        "prof-123",
        "service-123",
        "business-123",
        80000
      );

      expect(mockPsRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "ps-1",
          customPrice: 80000,
          customDuration: null,
        })
      );
    });

    it("traduce el choque de dos asignaciones a la vez", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessional);
      mockPsRepo.create.mockReturnValue(mockProfessionalService);
      mockPsRepo.save.mockRejectedValue({ code: "23505" });

      await expect(
        service.assignService("prof-123", "service-123", "business-123")
      ).rejects.toThrow(ConflictException);
    });

    it("debería lanzar NotFoundException si el profesional no pertenece al business", async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(
        service.assignService("prof-123", "service-123", "other-business")
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe("removeServiceAssignment", () => {
    it("debería eliminar la asignación de servicio", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessional);
      mockPsRepo.delete.mockResolvedValue({ affected: 1 } as any);

      await service.removeServiceAssignment(
        "prof-123",
        "service-123",
        "business-123"
      );

      expect(mockPsRepo.delete).toHaveBeenCalledWith({
        professionalId: "prof-123",
        serviceId: "service-123",
      });
    });
  });

  describe("getServices", () => {
    it("debería retornar todos los servicios del profesional", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessional);
      mockPsRepo.find.mockResolvedValue([mockProfessionalService]);

      const result = await service.getServices("prof-123", "business-123");

      expect(mockPsRepo.find).toHaveBeenCalledWith({
        where: { professionalId: "prof-123" },
      });
      expect(result).toEqual([mockProfessionalService]);
    });

    it("debería retornar array vacío si no hay servicios asignados", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessional);
      mockPsRepo.find.mockResolvedValue([]);

      const result = await service.getServices("prof-123", "business-123");

      expect(result).toEqual([]);
      expect(result).toHaveLength(0);
    });
  });

  describe("remove", () => {
    it("debería desactivar el profesional (soft delete) sin citas activas", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessional);
      mockRepo.update.mockResolvedValue({ affected: 1 } as any);

      await service.remove("prof-123", "business-123");

      // La consulta va acotada al negocio: contar citas del profesional en
      // toda la plataforma filtraba datos de otros negocios.
      expect(mockHttp.pedir).toHaveBeenCalledWith(
        "booking",
        "/internal/appointments/professional/prof-123/has-history?businessId=business-123"
      );
      expect(mockRepo.update).toHaveBeenCalledWith(
        { id: "prof-123", businessId: "business-123" },
        { active: false }
      );
    });

    it("publica la baja para que el escaparate lo oculte", async () => {
      mockRepo.findOne
        .mockResolvedValueOnce(mockProfessional)
        .mockResolvedValueOnce({ ...mockProfessional, active: false } as never);
      mockRepo.update.mockResolvedValue({ affected: 1 } as any);

      await service.remove("prof-123", "business-123");

      expect(mockOutboxSpec.enqueue).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          eventType: "core.professional.updated",
          payload: expect.objectContaining({
            professionalId: "prof-123",
            businessId: "business-123",
            active: false,
          }),
        })
      );
    });

    it("debería lanzar NotFoundException si el profesional no existe", async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(
        service.remove("non-existent", "business-123")
      ).rejects.toThrow(NotFoundException);
    });

    it("debería bloquear la inactivacion si hay citas activas (fail-closed)", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessional);
      mockHttp.pedir.mockResolvedValueOnce({
        hasHistory: true,
        totalAppointments: 5,
        completedAppointments: 2,
      });

      await expect(service.remove("prof-123", "business-123")).rejects.toThrow(
        BadRequestException
      );
      expect(mockRepo.update).not.toHaveBeenCalled();
    });

    it("debería permitir inactivar si todas las citas estan completadas", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessional);
      mockRepo.update.mockResolvedValue({ affected: 1 } as any);
      mockHttp.pedir.mockResolvedValueOnce({
        hasHistory: true,
        totalAppointments: 3,
        completedAppointments: 3,
      });

      await service.remove("prof-123", "business-123");

      expect(mockRepo.update).toHaveBeenCalledWith(
        { id: "prof-123", businessId: "business-123" },
        { active: false }
      );
    });

    it("debería bloquear (fail-closed) si booking-service no responde (error de red)", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessional);
      mockHttp.pedir.mockRejectedValue(
        new ServiceUnavailableException("booking-service no está disponible")
      );

      await expect(service.remove("prof-123", "business-123")).rejects.toThrow(
        ServiceUnavailableException
      );
      expect(mockRepo.update).not.toHaveBeenCalled();
    });

    it("debería bloquear (fail-closed) si booking-service responde no-2xx", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessional);
      mockHttp.pedir.mockRejectedValue(
        new ServiceUnavailableException("booking-service respondió 503")
      );

      await expect(service.remove("prof-123", "business-123")).rejects.toThrow(
        ServiceUnavailableException
      );
      expect(mockRepo.update).not.toHaveBeenCalled();
    });

    it("no debería producir NaN cuando la respuesta omite contadores", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessional);
      mockRepo.update.mockResolvedValue({ affected: 1 } as any);
      mockHttp.pedir.mockResolvedValueOnce({ hasHistory: false });

      await service.remove("prof-123", "business-123");

      expect(mockRepo.update).toHaveBeenCalledWith(
        { id: "prof-123", businessId: "business-123" },
        { active: false }
      );
    });
  });

  describe("configuración", () => {
    it("debería ser instanciable correctamente", () => {
      expect(service).toBeInstanceOf(ProfessionalsService);
    });

    it("debería tener los métodos necesarios", () => {
      expect(typeof service.create).toBe("function");
      expect(typeof service.findByBusiness).toBe("function");
      expect(typeof service.findById).toBe("function");
      expect(typeof service.update).toBe("function");
      expect(typeof service.assignService).toBe("function");
      expect(typeof service.removeServiceAssignment).toBe("function");
      expect(typeof service.getServices).toBe("function");
      expect(typeof service.remove).toBe("function");
    });
  });

  describe("findByUserId", () => {
    it("devuelve el profesional activo vinculado a esa cuenta", async () => {
      (mockRepo.findOne as jest.Mock).mockResolvedValue(mockProfessional);

      const resultado = await service.findByUserId("user-1", "business-123");

      expect(resultado).toBe(mockProfessional);
      expect(mockRepo.findOne).toHaveBeenCalledWith({
        where: { userId: "user-1", businessId: "business-123", active: true },
      });
    });

    it("devuelve null si la cuenta no tiene ficha de profesional", async () => {
      (mockRepo.findOne as jest.Mock).mockResolvedValue(null);

      await expect(
        service.findByUserId("user-1", "business-123")
      ).resolves.toBeNull();
    });
  });

  describe("foto del profesional", () => {
    const NEGOCIO = "632f8391-d9ba-4d76-bc2c-1d20dae78ff6";
    const FOTO = `/media/negocios/${NEGOCIO}/profesional/3f1c2b9a-7d4e-4a1b-9c3d-2e5f6a7b8c9d.webp`;
    const OTRA_FOTO = FOTO.replace("3f1c", "4f1c");

    it("no deja dar de alta con una foto que no se subió desde el panel", async () => {
      await expect(
        service.create(NEGOCIO, {
          name: "Ana",
          photo: "https://evil.example/ana.png",
        })
      ).rejects.toThrow(BadRequestException);
      expect(mockRepo.save).not.toHaveBeenCalled();
    });

    it("avisa al escaparate con nombre y foto y borra la foto anterior", async () => {
      mockRepo.findOne
        .mockResolvedValueOnce({ ...mockProfessional, photo: FOTO } as any)
        .mockResolvedValueOnce({
          ...mockProfessional,
          photo: OTRA_FOTO,
        } as any);

      await service.update("prof-123", NEGOCIO, { photo: OTRA_FOTO });

      expect(mockOutboxSpec.enqueue).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          eventType: "core.professional.updated",
          payload: expect.objectContaining({
            professionalId: "prof-123",
            businessId: NEGOCIO,
            name: mockProfessional.name,
            photo: OTRA_FOTO,
            active: mockProfessional.active,
          }),
        })
      );
      expect(mockImages.descartar).toHaveBeenCalledWith([FOTO], NEGOCIO);
    });
  });
});

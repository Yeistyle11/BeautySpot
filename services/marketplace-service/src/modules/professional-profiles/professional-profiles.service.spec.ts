import { Test } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import { MoreThan, Repository } from "typeorm";
import { ProfessionalProfilesService } from "./professional-profiles.service";
import { ProfessionalProfileEntity } from "../../entities/professional-profile.entity";
import { NotFoundException } from "@nestjs/common";

describe("ProfessionalProfilesService", () => {
  let service: ProfessionalProfilesService;
  let mockRepo: jest.Mocked<Repository<ProfessionalProfileEntity>>;

  const mockProfessionalProfile: ProfessionalProfileEntity = {
    id: "prof-profile-123",
    businessId: "business-123",
    professionalId: "prof-123",
    slug: "juan-perez",
    name: "Juan Pérez",
    photo: "photo.jpg",
    bio: "Especialista en cortes modernos",
    specialties: ["Cortes", "Barba"],
    yearsExp: 5,
    tagline: "El mejor corte de la ciudad",
    portfolio: ["portfolio1.jpg", "portfolio2.jpg"],
    socialInstagram: "@juanperez",
    active: true,
    visibleOnProfile: true,
    rating: 4.8,
    totalReviews: 50,
    createdAt: new Date(),
    updatedAt: new Date(),
    generateId: () => {},
  } as any;

  beforeEach(async () => {
    mockRepo = {
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
      update: jest.fn(),
      manager: {
        createQueryBuilder: jest.fn(),
      },
    } as any;

    const mockQueryBuilder = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      from: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getRawOne: jest.fn(),
    } as any;

    (mockRepo.manager.createQueryBuilder as any).mockReturnValue(
      mockQueryBuilder
    );

    const module = await Test.createTestingModule({
      providers: [
        ProfessionalProfilesService,
        {
          provide: getRepositoryToken(ProfessionalProfileEntity),
          useValue: mockRepo,
        },
      ],
    }).compile();

    service = module.get<ProfessionalProfilesService>(
      ProfessionalProfilesService
    );
  });

  describe("sincronizar", () => {
    const ficha = {
      professionalId: "prof-123",
      businessId: "business-123",
      name: "Juan Pérez",
      photo: "photo.jpg",
      specialties: ["Cortes", "Barba"],
    };

    it("crea el perfil con un slug a partir del nombre", async () => {
      mockRepo.findOne.mockResolvedValue(null);
      mockRepo.create.mockImplementation((x: any) => x);
      mockRepo.save.mockImplementation(async (x: any) => x);

      await service.sincronizar(ficha);

      expect(mockRepo.findOne).toHaveBeenCalledWith({
        where: { professionalId: "prof-123", businessId: "business-123" },
      });
      expect(mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ ...ficha, slug: "juan-perez" })
      );
    });

    it("actualiza el existente sin perder lo que el evento no trae", async () => {
      const existente = {
        ...mockProfessionalProfile,
        photo: "vieja.jpg",
        specialties: ["Cortes"],
        tagline: "El mejor fade",
      } as any;
      mockRepo.findOne.mockResolvedValue(existente);
      mockRepo.save.mockImplementation(async (x: any) => x);

      await service.sincronizar({
        professionalId: "prof-123",
        businessId: "business-123",
        name: "Juan P.",
      });

      expect(existente).toMatchObject({
        name: "Juan P.",
        photo: "vieja.jpg",
        specialties: ["Cortes"],
        tagline: "El mejor fade",
      });
      expect(mockRepo.create).not.toHaveBeenCalled();
    });

    it("la baja lo saca del escaparate y la vuelta lo recupera", async () => {
      const existente = { ...mockProfessionalProfile, active: true } as any;
      mockRepo.findOne.mockResolvedValue(existente);
      mockRepo.save.mockImplementation(async (x: any) => x);

      await service.sincronizar({ ...ficha, active: false });
      expect(existente.active).toBe(false);

      await service.sincronizar({ ...ficha, active: true });
      expect(existente.active).toBe(true);
    });

    it("no abre perfil para un profesional que llega dado de baja", async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await service.sincronizar({ ...ficha, active: false });

      expect(mockRepo.save).not.toHaveBeenCalled();
    });

    // El alta y la primera edición pueden llegar a la vez por colas distintas.
    it("si otro evento lo creó a la vez, actualiza ese", async () => {
      const existente = { ...mockProfessionalProfile } as any;
      mockRepo.findOne
        .mockResolvedValueOnce(null) // primera pasada
        .mockResolvedValueOnce(null) // slug libre
        .mockResolvedValueOnce(existente); // segunda pasada
      mockRepo.create.mockImplementation((x: any) => x);
      mockRepo.save
        .mockRejectedValueOnce(
          Object.assign(new Error("dup"), { code: "23505" })
        )
        .mockImplementation(async (x: any) => x);

      await service.sincronizar({ ...ficha, name: "Juan" });

      expect(mockRepo.save).toHaveBeenLastCalledWith(existente);
      expect(existente.name).toBe("Juan");
    });
  });

  describe("updateProfile", () => {
    it("debería actualizar el perfil del profesional", async () => {
      const dto = {
        tagline: "El mejor corte",
        socialInstagram: "@juanperez_new",
      };

      mockRepo.findOne.mockResolvedValue(mockProfessionalProfile);
      mockRepo.save.mockResolvedValue(mockProfessionalProfile);

      const result = await service.updateProfile(
        "prof-123",
        "business-123",
        dto
      );

      expect(mockProfessionalProfile.tagline).toBe(dto.tagline);
      expect(mockProfessionalProfile.socialInstagram).toBe(dto.socialInstagram);
      expect(mockRepo.save).toHaveBeenCalledWith(mockProfessionalProfile);
      expect(result).toEqual(mockProfessionalProfile);
    });

    it("debería lanzar NotFoundException si el perfil no existe", async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(
        service.updateProfile("non-existent", "business-123", {})
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.updateProfile("non-existent", "business-123", {})
      ).rejects.toThrow("Perfil de profesional no encontrado");
    });
  });

  describe("toggleVisibility", () => {
    it("debería hacer visible un profesional", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessionalProfile);
      mockRepo.save.mockResolvedValue(mockProfessionalProfile);

      const result = await service.toggleVisibility(
        "prof-123",
        "business-123",
        true
      );

      expect(mockProfessionalProfile.visibleOnProfile).toBe(true);
      expect(mockRepo.save).toHaveBeenCalledWith(mockProfessionalProfile);
      expect(result).toEqual(mockProfessionalProfile);
    });

    it("debería hacer invisible un profesional", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessionalProfile);
      mockRepo.save.mockResolvedValue(mockProfessionalProfile);

      const result = await service.toggleVisibility(
        "prof-123",
        "business-123",
        false
      );

      expect(mockProfessionalProfile.visibleOnProfile).toBe(false);
      expect(mockRepo.save).toHaveBeenCalledWith(mockProfessionalProfile);
      expect(result).toEqual(mockProfessionalProfile);
    });

    it("debería lanzar NotFoundException si el perfil no existe", async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(
        service.toggleVisibility("non-existent", "business-123", true)
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe("findVisibleByBusiness", () => {
    it("debería retornar profesionales visibles del negocio", async () => {
      const professionals = [
        mockProfessionalProfile,
        { ...mockProfessionalProfile, professionalId: "prof-456" } as any,
      ];
      mockRepo.find.mockResolvedValue(professionals);

      const result = await service.findVisibleByBusiness("business-123");

      expect(mockRepo.find).toHaveBeenCalledWith({
        where: {
          businessId: "business-123",
          active: true,
          visibleOnProfile: true,
        },
        order: { rating: "DESC" },
      });
      expect(result).toEqual(professionals);
    });
  });

  describe("findBySlug", () => {
    it("debería retornar perfil por slug", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessionalProfile);

      const result = await service.findBySlug("juan-perez");

      expect(mockRepo.findOne).toHaveBeenCalledWith({
        where: { slug: "juan-perez", active: true, visibleOnProfile: true },
      });
      expect(result).toEqual(mockProfessionalProfile);
    });

    it("debería lanzar NotFoundException si el perfil no existe", async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.findBySlug("non-existent")).rejects.toThrow(
        NotFoundException
      );
    });
  });

  describe("findTopRated", () => {
    it("debería retornar profesionales mejor calificados", async () => {
      const topRated = [
        mockProfessionalProfile,
        { ...mockProfessionalProfile, rating: 4.9 } as any,
      ];
      mockRepo.find.mockResolvedValue(topRated);

      const result = await service.findTopRated(10);

      expect(mockRepo.find).toHaveBeenCalledWith({
        where: {
          active: true,
          visibleOnProfile: true,
          totalReviews: MoreThan(0),
        },
        order: { rating: "DESC", totalReviews: "DESC" },
        take: 10,
      });
      expect(result).toEqual(topRated);
    });

    // Sin reseñas no hay valoración que destacar, igual que en los negocios.
    it("deja fuera a quien no tiene ninguna reseña", async () => {
      mockRepo.find.mockResolvedValue([]);

      await service.findTopRated(10);

      const [{ where }] = (mockRepo.find as jest.Mock).mock.calls[0];
      expect(where.totalReviews).toEqual(MoreThan(0));
    });
  });

  describe("updateRating", () => {
    // La media del profesional cuenta lo mismo que la del negocio: ocultar una
    // resena no la mueve.
    it("cuenta también las reseñas ocultas", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessionalProfile);
      const qb = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue({ avg: "2.5", count: "8" }),
      } as any;
      (mockRepo.manager.createQueryBuilder as any).mockReturnValue(qb);

      await service.updateRating("prof-123");

      expect(qb.andWhere).not.toHaveBeenCalled();
    });

    it("debería actualizar el rating del profesional", async () => {
      mockRepo.findOne.mockResolvedValue(mockProfessionalProfile);
      mockRepo.update.mockResolvedValue({ affected: 1 } as any);

      const mockQueryBuilder = {
        select: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        from: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getRawOne: jest.fn().mockResolvedValue({ avg: "4.8", count: "50" }),
      } as any;

      (mockRepo.manager.createQueryBuilder as any).mockReturnValue(
        mockQueryBuilder
      );

      await service.updateRating("prof-123");

      expect(mockRepo.update).toHaveBeenCalledWith(
        { professionalId: "prof-123" },
        {
          rating: 4.8,
          totalReviews: 50,
        }
      );
    });

    it("no debería hacer nada si el perfil no existe", async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await service.updateRating("non-existent");

      expect(mockRepo.update).not.toHaveBeenCalled();
    });
  });
});

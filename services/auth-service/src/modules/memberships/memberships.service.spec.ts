import { Test } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import { DataSource, Not, IsNull } from "typeorm";
import { MembershipsService, MembershipActor } from "./memberships.service";
import { Membership } from "../../entities/membership.entity";
import { AuditLog } from "../../entities/audit-log.entity";
import { Role } from "@beautyspot/shared-types";
import {
  ConflictException,
  NotFoundException,
  ForbiddenException,
} from "@nestjs/common";
import { TokenVersionStore, OutboxService } from "@beautyspot/nest-common";
import { EventNames } from "@beautyspot/event-types";

describe("MembershipsService", () => {
  let service: MembershipsService;
  let mockRepo: jest.Mocked<any>;
  let mockAuditRepo: jest.Mocked<any>;
  let mockTokenVersionStore: jest.Mocked<TokenVersionStore>;
  let mockOutbox: jest.Mocked<OutboxService>;

  const actor: MembershipActor = {
    userId: "admin-123",
    role: Role.OWNER,
    businessId: "biz-123",
  };

  const mockUser = {
    id: "user-123",
    email: "staff@negocio.com",
    password: "$2b$12$hashdeejemplo",
    name: "Staff",
    generateId: () => {},
  } as any;

  const mockMembership: Membership = {
    id: "mem-123",
    userId: "user-123",
    businessId: "biz-123",
    role: Role.ADMIN,
    active: true,
    acceptedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    user: mockUser,
    generateId: () => {},
  } as any;

  beforeEach(async () => {
    mockRepo = {
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
      update: jest.fn(),
      merge: jest.fn((entidad: any, cambios: any) =>
        Object.assign(entidad, cambios)
      ),
    } as any;

    mockAuditRepo = {
      create: jest.fn(),
      save: jest.fn(),
    } as any;

    const mockManager = {
      getRepository: jest.fn((target: any) =>
        target === Membership ? mockRepo : mockAuditRepo
      ),
    };
    const mockDataSource: any = {
      transaction: jest.fn((cb: any) => cb(mockManager)),
    };
    mockTokenVersionStore = {
      getVersion: jest.fn().mockResolvedValue(0),
      bumpVersion: jest.fn().mockResolvedValue(1),
    } as any;
    mockOutbox = { enqueue: jest.fn().mockResolvedValue(undefined) } as any;

    const module = await Test.createTestingModule({
      providers: [
        MembershipsService,
        { provide: getRepositoryToken(Membership), useValue: mockRepo },
        { provide: getRepositoryToken(AuditLog), useValue: mockAuditRepo },
        { provide: DataSource, useValue: mockDataSource },
        { provide: TokenVersionStore, useValue: mockTokenVersionStore },
        { provide: OutboxService, useValue: mockOutbox },
      ],
    }).compile();

    service = module.get<MembershipsService>(MembershipsService);
  });

  describe("asegurar", () => {
    const dueno = {
      userId: "user-123",
      businessId: "biz-123",
      role: Role.OWNER,
      invitedBy: "user-123",
    };

    it("devuelve la membresía activa sin crear otra", async () => {
      mockRepo.findOne.mockResolvedValue(mockMembership);

      await expect(service.asegurar(dueno)).resolves.toBe(mockMembership);
      expect(mockRepo.save).not.toHaveBeenCalled();
      expect(mockOutbox.enqueue).not.toHaveBeenCalled();
    });

    it("la crea aceptada si no existe", async () => {
      mockRepo.findOne.mockResolvedValue(null);
      mockRepo.create.mockImplementation((m: any) => m);
      mockRepo.save.mockImplementation(async (m: any) => m);

      const result = await service.asegurar(dueno);

      expect(result).toMatchObject({
        role: Role.OWNER,
        acceptedAt: expect.any(Date),
      });
    });

    it("si la otra vía la creó a la vez, devuelve esa", async () => {
      mockRepo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(mockMembership);
      mockRepo.create.mockImplementation((m: any) => m);
      mockRepo.save.mockRejectedValue(
        Object.assign(new Error("duplicate key"), { code: "23505" })
      );

      await expect(service.asegurar(dueno)).resolves.toBe(mockMembership);
    });

    it("propaga el error si tampoco hay membresía después", async () => {
      mockRepo.findOne.mockResolvedValue(null);
      mockRepo.create.mockImplementation((m: any) => m);
      mockRepo.save.mockRejectedValue(new Error("sin conexión"));

      await expect(service.asegurar(dueno)).rejects.toThrow("sin conexión");
    });
  });

  describe("create", () => {
    it("debería crear una membresía exitosamente", async () => {
      const data = {
        userId: "user-456",
        businessId: "biz-456",
        role: Role.RECEPTIONIST,
      };

      mockRepo.findOne.mockResolvedValue(null);
      mockRepo.create.mockReturnValue(mockMembership);
      mockRepo.save.mockResolvedValue(mockMembership);

      const result = await service.create(data, actor);

      expect(result).toEqual(mockMembership);
      expect(mockOutbox.enqueue).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          eventType: EventNames.AUTH_MEMBERSHIP_CREATED,
          aggregateType: "memberships",
        })
      );
      expect(mockRepo.findOne).toHaveBeenCalledWith({
        where: { userId: data.userId, businessId: data.businessId },
        lock: { mode: "pessimistic_write" },
      });
      expect(mockRepo.create).toHaveBeenCalledWith({
        ...data,
        acceptedAt: expect.any(Date),
      });
    });

    it("debería crear una membresía sin actor (uso interno)", async () => {
      const data = {
        userId: "user-456",
        businessId: "biz-456",
        role: Role.RECEPTIONIST,
      };

      mockRepo.findOne.mockResolvedValue(null);
      mockRepo.create.mockReturnValue(mockMembership);
      mockRepo.save.mockResolvedValue(mockMembership);

      await service.create(data);

      expect(mockAuditRepo.save).not.toHaveBeenCalled();
    });

    it("debería lanzar ForbiddenException si el usuario ya es miembro", async () => {
      const data = {
        userId: "user-123",
        businessId: "biz-123",
        role: Role.RECEPTIONIST,
      };

      mockRepo.findOne.mockResolvedValue(mockMembership);

      await expect(service.create(data)).rejects.toThrow(ForbiddenException);
      await expect(service.create(data)).rejects.toThrow(
        "El usuario ya es miembro de este negocio"
      );
    });

    it("reactiva con el rol nuevo la membresía de alguien dado de baja", async () => {
      const dadaDeBaja = {
        ...mockMembership,
        role: Role.ADMIN,
        active: false,
        invitedBy: "otro",
      };
      mockRepo.findOne.mockResolvedValue(dadaDeBaja);
      mockRepo.save.mockImplementation(async (m: any) => m);

      const result = await service.create(
        {
          userId: "user-123",
          businessId: "biz-123",
          role: Role.RECEPTIONIST,
          invitedBy: "admin-123",
        },
        actor,
        true
      );

      expect(mockRepo.create).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        id: "mem-123",
        role: Role.RECEPTIONIST,
        active: true,
        acceptedAt: null,
        invitedBy: "admin-123",
      });
      expect(mockOutbox.enqueue).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          eventType: EventNames.AUTH_MEMBERSHIP_CREATED,
          aggregateId: "mem-123",
        })
      );
    });

    it("responde 409 si otra alta simultánea ganó la unicidad", async () => {
      mockRepo.findOne.mockResolvedValue(null);
      mockRepo.create.mockReturnValue(mockMembership);
      mockRepo.save.mockRejectedValue(
        Object.assign(new Error("duplicate key"), { code: "23505" })
      );

      await expect(
        service.create({
          userId: "user-456",
          businessId: "biz-456",
          role: Role.RECEPTIONIST,
        })
      ).rejects.toThrow(ConflictException);
    });

    it("debería aceptar invitedBy opcional", async () => {
      const data = {
        userId: "user-789",
        businessId: "biz-789",
        role: Role.PROFESSIONAL,
        invitedBy: "user-123",
      };

      mockRepo.findOne.mockResolvedValue(null);
      mockRepo.create.mockReturnValue(mockMembership);
      mockRepo.save.mockResolvedValue(mockMembership);

      await service.create(data);

      expect(mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ invitedBy: "user-123" })
      );
    });

    it("debería registrar audit log al crear con actor", async () => {
      const data = {
        userId: "user-456",
        businessId: "biz-456",
        role: Role.RECEPTIONIST,
      };

      mockRepo.findOne.mockResolvedValue(null);
      mockRepo.create.mockReturnValue(mockMembership);
      mockRepo.save.mockResolvedValue(mockMembership);

      await service.create(data, actor);

      expect(mockAuditRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: actor.userId,
          action: "MEMBERSHIP_CREATED",
          entity: "memberships",
        })
      );
    });

    // La invitación nace pendiente: no vincula a nadie hasta que la acepta.
    it("con requiereAceptacion nace pendiente (acceptedAt null)", async () => {
      const data = {
        userId: "user-456",
        businessId: "biz-456",
        role: Role.RECEPTIONIST,
      };
      mockRepo.findOne.mockResolvedValue(null);
      mockRepo.create.mockReturnValue(mockMembership);
      mockRepo.save.mockResolvedValue(mockMembership);

      await service.create(data, actor, true);

      expect(mockRepo.create).toHaveBeenCalledWith({
        ...data,
        acceptedAt: null,
      });
    });

    it("un ADMIN no puede conceder el rol OWNER", async () => {
      const adminActor: MembershipActor = {
        userId: "admin-1",
        role: Role.ADMIN,
        businessId: "biz-123",
      };
      await expect(
        service.create(
          { userId: "u", businessId: "biz-123", role: Role.OWNER },
          adminActor
        )
      ).rejects.toThrow(ForbiddenException);
    });

    it("el OWNER sí puede conceder el rol OWNER", async () => {
      mockRepo.findOne.mockResolvedValue(null);
      mockRepo.create.mockReturnValue(mockMembership);
      mockRepo.save.mockResolvedValue(mockMembership);

      await expect(
        service.create(
          { userId: "u", businessId: "biz-123", role: Role.OWNER },
          actor // OWNER
        )
      ).resolves.toBeDefined();
    });
  });

  describe("accept", () => {
    it("acepta la invitación del propio usuario y sube su versión de token", async () => {
      const pendiente = { ...mockMembership, acceptedAt: null };
      mockRepo.findOne.mockResolvedValue(pendiente);
      mockRepo.save.mockImplementation(async (m: any) => m);

      const result = await service.accept("mem-123", "user-123");

      expect(result.acceptedAt).toBeInstanceOf(Date);
      expect(mockTokenVersionStore.bumpVersion).toHaveBeenCalledWith(
        "user-123"
      );
      expect(mockAuditRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ action: "MEMBERSHIP_ACCEPTED" })
      );
    });

    it("no deja aceptar la invitación de otro usuario", async () => {
      mockRepo.findOne.mockResolvedValue({
        ...mockMembership,
        acceptedAt: null,
      });

      await expect(service.accept("mem-123", "otro-usuario")).rejects.toThrow(
        NotFoundException
      );
    });

    it("es idempotente: una ya aceptada no se vuelve a tocar", async () => {
      mockRepo.findOne.mockResolvedValue(mockMembership); // acceptedAt ya puesto

      await service.accept("mem-123", "user-123");

      expect(mockRepo.save).not.toHaveBeenCalled();
      expect(mockTokenVersionStore.bumpVersion).not.toHaveBeenCalled();
    });
  });

  describe("updateRole", () => {
    it("debería actualizar el rol de una membresía", async () => {
      const membership = {
        ...mockMembership,
        role: Role.RECEPTIONIST,
        generateId: () => {},
      };
      mockRepo.findOne.mockResolvedValue(membership);
      mockRepo.save.mockResolvedValue({
        ...membership,
        role: Role.ADMIN,
      } as any);

      const result = await service.updateRole("mem-123", Role.ADMIN, actor);

      expect(result.role).toBe(Role.ADMIN);
      expect(mockRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ role: Role.ADMIN })
      );
    });

    it("debería lanzar NotFoundException si la membresía no existe", async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(
        service.updateRole("mem-999", Role.ADMIN, actor)
      ).rejects.toThrow(NotFoundException);
    });

    it("debería lanzar NotFoundException si la membresía pertenece a otro negocio (IDOR)", async () => {
      mockRepo.findOne.mockResolvedValue(null);

      const otherBizActor: MembershipActor = {
        userId: "admin-123",
        role: Role.OWNER,
        businessId: "biz-OTHER",
      };
      await expect(
        service.updateRole("mem-123", Role.ADMIN, otherBizActor)
      ).rejects.toThrow(NotFoundException);
    });

    it("debería lanzar ForbiddenException si se intenta cambiar rol del OWNER sin ser Super Admin", async () => {
      const ownerMembership = {
        ...mockMembership,
        role: Role.OWNER,
        generateId: () => {},
      };
      mockRepo.findOne.mockResolvedValue(ownerMembership);

      await expect(
        service.updateRole("mem-123", Role.ADMIN, actor)
      ).rejects.toThrow(ForbiddenException);
    });

    it("debería permitir cambiar rol del OWNER si requester es Super Admin", async () => {
      const ownerMembership = {
        ...mockMembership,
        role: Role.OWNER,
        generateId: () => {},
      };
      mockRepo.findOne.mockResolvedValue(ownerMembership);
      mockRepo.save.mockResolvedValue({
        ...ownerMembership,
        role: Role.ADMIN,
        generateId: () => {},
      } as any);

      const superAdminActor: MembershipActor = {
        userId: "super-1",
        role: Role.SUPER_ADMIN,
      };
      const result = await service.updateRole(
        "mem-123",
        Role.ADMIN,
        superAdminActor
      );

      expect(mockRepo.save).toHaveBeenCalled();
      expect(result.role).toBe(Role.ADMIN);
    });

    it("debería registrar audit log con previousRole y newRole", async () => {
      const membership = {
        ...mockMembership,
        role: Role.RECEPTIONIST,
        generateId: () => {},
      };
      mockRepo.findOne.mockResolvedValue(membership);
      mockRepo.save.mockResolvedValue({
        ...membership,
        role: Role.ADMIN,
      } as any);

      await service.updateRole("mem-123", Role.ADMIN, actor);

      expect(mockAuditRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "MEMBERSHIP_ROLE_CHANGED",
          changes: expect.objectContaining({
            previousRole: Role.RECEPTIONIST,
            newRole: Role.ADMIN,
          }),
        })
      );
    });

    it("SUPER_ADMIN debería poder operar sin restricción de businessId", async () => {
      const superAdminActor: MembershipActor = {
        userId: "super-1",
        role: Role.SUPER_ADMIN,
      };
      const membership = {
        ...mockMembership,
        businessId: "biz-OTHER",
        role: Role.ADMIN,
        generateId: () => {},
      };
      mockRepo.findOne.mockResolvedValue(membership);
      mockRepo.save.mockResolvedValue(membership);

      await service.updateRole("mem-123", Role.PROFESSIONAL, superAdminActor);

      expect(mockRepo.findOne).toHaveBeenCalledWith({
        where: { id: "mem-123" },
      });
    });
  });

  describe("deactivate", () => {
    it("debería desactivar una membresía", async () => {
      mockRepo.findOne.mockResolvedValue(mockMembership);
      mockRepo.update.mockResolvedValue({ affected: 1 } as any);

      await service.deactivate("mem-123", actor);

      expect(mockRepo.update).toHaveBeenCalledWith("mem-123", {
        active: false,
      });
    });

    it("debería lanzar NotFoundException si la membresía no existe", async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.deactivate("mem-999", actor)).rejects.toThrow(
        NotFoundException
      );
    });

    it("debería lanzar ForbiddenException si se intenta desactivar al OWNER", async () => {
      const ownerMembership = {
        ...mockMembership,
        role: Role.OWNER,
        generateId: () => {},
      };
      mockRepo.findOne.mockResolvedValue(ownerMembership);

      await expect(service.deactivate("mem-123", actor)).rejects.toThrow(
        ForbiddenException
      );
    });

    it("debería registrar audit log al desactivar", async () => {
      mockRepo.findOne.mockResolvedValue(mockMembership);
      mockRepo.update.mockResolvedValue({ affected: 1 } as any);

      await service.deactivate("mem-123", actor);

      expect(mockAuditRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "MEMBERSHIP_DEACTIVATED",
        })
      );
    });
  });

  describe("findByUserAndBusiness", () => {
    it("debería encontrar membresía activa por usuario y negocio", async () => {
      mockRepo.findOne.mockResolvedValue(mockMembership);

      const result = await service.findByUserAndBusiness("user-123", "biz-123");

      expect(result).toEqual(mockMembership);
      expect(mockRepo.findOne).toHaveBeenCalledWith({
        where: { userId: "user-123", businessId: "biz-123", active: true },
      });
    });

    it("debería retornar null si no encuentra membresía", async () => {
      mockRepo.findOne.mockResolvedValue(null);

      const result = await service.findByUserAndBusiness("user-999", "biz-999");

      expect(result).toBeNull();
    });
  });

  describe("findByBusiness", () => {
    it("debería encontrar todas las membresías activas de un negocio", async () => {
      const memberships = [
        mockMembership,
        { ...mockMembership, id: "mem-456", userId: "user-456" } as any,
      ];

      mockRepo.findOne.mockResolvedValue(mockMembership);
      mockRepo.find.mockResolvedValue(memberships);

      const result = await service.findByBusiness("biz-123", actor);

      expect(result).toHaveLength(2);
      expect(mockRepo.find).toHaveBeenCalledWith({
        where: {
          businessId: "biz-123",
          active: true,
          acceptedAt: Not(IsNull()),
        },
        relations: ["user"],
      });
    });

    it("no debería exponer la contraseña del usuario en el listado", async () => {
      mockRepo.findOne.mockResolvedValue(mockMembership);
      mockRepo.find.mockResolvedValue([mockMembership]);

      const result = await service.findByBusiness("biz-123", actor);

      expect(result[0].user).not.toHaveProperty("password");
      expect(result[0].user.email).toBe("staff@negocio.com");
      expect(JSON.stringify(result)).not.toContain("$2b$12$");
    });

    it("debería lanzar ForbiddenException si el caller no pertenece al negocio", async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.findByBusiness("biz-OTHER", actor)).rejects.toThrow(
        ForbiddenException
      );
    });

    it("no lista el equipo de un negocio que no es el activo, aunque pertenezca a él", async () => {
      mockRepo.findOne.mockResolvedValue(mockMembership);

      await expect(
        service.findByBusiness("biz-OTHER", { ...actor, businessId: "biz-123" })
      ).rejects.toThrow(ForbiddenException);
      expect(mockRepo.find).not.toHaveBeenCalled();
    });

    it("SUPER_ADMIN debería poder listar sin verificación de membresía", async () => {
      mockRepo.find.mockResolvedValue([mockMembership]);

      const superAdminActor: MembershipActor = {
        userId: "super-1",
        role: Role.SUPER_ADMIN,
      };
      await service.findByBusiness("biz-ANY", superAdminActor);

      expect(mockRepo.findOne).not.toHaveBeenCalled();
      expect(mockRepo.find).toHaveBeenCalled();
    });

    it("debería retornar array vacío si no hay membresías", async () => {
      mockRepo.findOne.mockResolvedValue(mockMembership);
      mockRepo.find.mockResolvedValue([]);

      const result = await service.findByBusiness("biz-123", actor);

      expect(result).toEqual([]);
    });
  });
});

import { Test, TestingModule } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import { DataSource, Not, IsNull } from "typeorm";
import { ConfigService } from "@nestjs/config";
import { UsersService } from "./users.service";
import { User } from "../../entities/user.entity";
import { Membership } from "../../entities/membership.entity";
import { AuditLog } from "../../entities/audit-log.entity";
import {
  NotFoundException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import { Role } from "@beautyspot/shared-types";
import {
  TokenVersionStore,
  OutboxService,
  InternalHttpClient,
} from "@beautyspot/nest-common";
import { CreateStaffDto } from "./dto/create-staff.dto";
import { UpdateStaffDto } from "./dto/update-staff.dto";
import { AuthService } from "../auth/auth.service";

describe("UsersService", () => {
  let service: UsersService;
  let mockUserRepository: jest.Mocked<any>;
  let mockMembershipRepository: jest.Mocked<any>;
  let mockHttpUsers: { enviar: jest.Mock };
  let mockAuditLogRepository: jest.Mocked<any>;
  let mockTokenVersionStore: jest.Mocked<TokenVersionStore>;
  let mockOutboxUsers: { enqueue: jest.Mock };
  let mockAuthService: {
    forgotPassword: jest.Mock;
    resendVerification: jest.Mock;
    contrasenaInservible: jest.Mock;
    emitirAltaDeStaff: jest.Mock;
  };

  const mockUser: User = {
    id: "user-123",
    email: "test@example.com",
    name: "Test User",
    phone: "+573001234567",
    birthDate: null,
    password: "hashed-password",
    active: true,
    avatar: "",
    emailVerified: true,
    currentBusinessId: "",
    tokenVersion: 0,
    failedLoginAttempts: 0,
    lockedUntil: null,
    lockoutCount: 0,
    ultimoAvisoDeBloqueo: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    memberships: [],
    passwordResets: [],
    generateId: () => {},
  };

  const mockMembership: Membership = {
    id: "membership-123",
    userId: "user-123",
    role: Role.OWNER,
    active: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    invitedBy: "",
    acceptedAt: null,
    businessId: "business-123",
    generateId: () => {},
  } as any;

  beforeEach(async () => {
    mockUserRepository = {
      findOne: jest.fn(),
      update: jest.fn(),
      find: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
    } as any;

    mockMembershipRepository = {
      // Sin otras membresías: la cuenta es solo de este negocio.
      find: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      findOne: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
    } as any;

    mockAuditLogRepository = {
      create: jest.fn(),
      save: jest.fn(),
    } as any;

    const mockManager = {
      getRepository: jest.fn((target: any) => {
        if (target === User) return mockUserRepository;
        if (target === Membership) return mockMembershipRepository;
        return mockAuditLogRepository;
      }),
    };
    const mockDataSource: any = {
      transaction: jest.fn((cb: any) => cb(mockManager)),
    };
    mockTokenVersionStore = {
      getVersion: jest.fn().mockResolvedValue(0),
      bumpVersion: jest.fn().mockResolvedValue(1),
    } as any;

    mockOutboxUsers = { enqueue: jest.fn().mockResolvedValue(undefined) };
    // Los nombres de negocio los resuelve core; por defecto no devuelve ninguno.
    mockHttpUsers = { enviar: jest.fn().mockResolvedValue([]) };
    mockAuthService = {
      forgotPassword: jest.fn().mockResolvedValue({ message: "ok" }),
      resendVerification: jest.fn().mockResolvedValue({ message: "ok" }),
      contrasenaInservible: jest.fn().mockResolvedValue("hash-inservible"),
      emitirAltaDeStaff: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        { provide: OutboxService, useValue: mockOutboxUsers },
        { provide: AuthService, useValue: mockAuthService },
        {
          // Los nombres de negocio los resuelve core; aquí basta con que no
          // devuelva ninguno.
          provide: InternalHttpClient,
          useValue: mockHttpUsers,
        },
        UsersService,
        {
          provide: getRepositoryToken(User),
          useValue: mockUserRepository,
        },
        {
          provide: getRepositoryToken(Membership),
          useValue: mockMembershipRepository,
        },
        {
          provide: getRepositoryToken(AuditLog),
          useValue: mockAuditLogRepository,
        },
        { provide: DataSource, useValue: mockDataSource },
        { provide: TokenVersionStore, useValue: mockTokenVersionStore },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              if (key === "BCRYPT_SALT_ROUNDS") return "12";
              return undefined;
            }),
          },
        },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  describe("findById", () => {
    it("debería retornar el usuario cuando existe", async () => {
      mockUserRepository.findOne.mockResolvedValue(mockUser);

      const result = await service.findById("user-123");

      expect(result).toEqual(mockUser);
      expect(mockUserRepository.findOne).toHaveBeenCalledWith({
        where: { id: "user-123" },
      });
    });

    it("debería lanzar NotFoundException cuando el usuario no existe", async () => {
      mockUserRepository.findOne.mockResolvedValue(null);

      await expect(service.findById("non-existent")).rejects.toThrow(
        NotFoundException
      );
      await expect(service.findById("non-existent")).rejects.toThrow(
        "Usuario no encontrado"
      );
    });
  });

  describe("versionDeToken", () => {
    it("lee la versión guardada en la tabla, no la de la caché", async () => {
      mockUserRepository.findOne.mockResolvedValue({ tokenVersion: 3 });

      await expect(service.versionDeToken("user-123")).resolves.toBe(3);
      expect(mockUserRepository.findOne).toHaveBeenCalledWith({
        where: { id: "user-123" },
        select: { id: true, tokenVersion: true },
      });
    });

    it("da 0 para una cuenta que ya no existe", async () => {
      mockUserRepository.findOne.mockResolvedValue(null);

      await expect(service.versionDeToken("borrado")).resolves.toBe(0);
    });
  });

  describe("contacto", () => {
    it("da correo, nombre y nacimiento, nada de la contraseña", async () => {
      mockUserRepository.findOne.mockResolvedValue({
        id: "user-123",
        email: "dueno@example.com",
        name: "Yeison",
        birthDate: "1990-05-17",
      });

      await expect(service.contacto("user-123")).resolves.toEqual({
        email: "dueno@example.com",
        name: "Yeison",
        birthDate: "1990-05-17",
      });
      expect(mockUserRepository.findOne).toHaveBeenCalledWith({
        where: { id: "user-123" },
        select: { id: true, email: true, name: true, birthDate: true },
      });
    });

    it("da null para una cuenta que no existe", async () => {
      mockUserRepository.findOne.mockResolvedValue(null);

      await expect(service.contacto("borrado")).resolves.toBeNull();
    });
  });

  describe("findByEmail", () => {
    it("debería retornar el usuario cuando existe", async () => {
      mockUserRepository.findOne.mockResolvedValue(mockUser);

      const result = await service.findByEmail("test@example.com");

      expect(result).toEqual(mockUser);
      expect(mockUserRepository.findOne).toHaveBeenCalledWith({
        where: { email: "test@example.com" },
      });
    });

    it("debería retornar null cuando el usuario no existe", async () => {
      mockUserRepository.findOne.mockResolvedValue(null);

      const result = await service.findByEmail("nonexistent@example.com");

      expect(result).toBeNull();
    });

    it("debería manejar diferentes cases de email", async () => {
      mockUserRepository.findOne.mockResolvedValue(mockUser);

      await service.findByEmail("TEST@EXAMPLE.COM");

      expect(mockUserRepository.findOne).toHaveBeenCalledWith({
        where: { email: "TEST@EXAMPLE.COM" },
      });
    });
  });

  describe("updateProfile", () => {
    it("debería actualizar el perfil correctamente", async () => {
      const updateData = {
        name: "Updated Name",
        phone: "+573009876543",
      };

      const updatedUser = { ...mockUser, ...updateData } as any;

      mockUserRepository.update.mockResolvedValue({ affected: 1 } as any);
      mockUserRepository.findOne.mockResolvedValue(updatedUser);

      const result = await service.updateProfile("user-123", updateData);

      expect(mockUserRepository.update).toHaveBeenCalledWith(
        "user-123",
        updateData
      );
      expect(mockUserRepository.findOne).toHaveBeenCalledWith({
        where: { id: "user-123" },
      });
      expect(result).not.toHaveProperty("password");
      expect(result.name).toBe("Updated Name");
      expect(result.phone).toBe("+573009876543");
    });

    it("debería permitir actualizar solo el nombre", async () => {
      const updateData = { name: "New Name" };

      const updatedUser = { ...mockUser, name: "New Name" } as any;

      mockUserRepository.update.mockResolvedValue({ affected: 1 } as any);
      mockUserRepository.findOne.mockResolvedValue(updatedUser);

      const result = await service.updateProfile("user-123", updateData);

      expect(mockUserRepository.update).toHaveBeenCalledWith(
        "user-123",
        updateData
      );
      expect(result.name).toBe("New Name");
    });

    it("debería permitir actualizar solo el teléfono", async () => {
      const updateData = { phone: "+573009876543" };

      const updatedUser = { ...mockUser, phone: "+573009876543" } as any;

      mockUserRepository.update.mockResolvedValue({ affected: 1 } as any);
      mockUserRepository.findOne.mockResolvedValue(updatedUser);

      const result = await service.updateProfile("user-123", updateData);

      expect(result.phone).toBe("+573009876543");
    });

    it("debería permitir actualizar el avatar", async () => {
      const updateData = {
        avatar:
          "/media/negocios/11111111-1111-4111-8111-111111111111/profesional/22222222-2222-4222-8222-222222222222.webp",
      };

      const updatedUser = {
        ...mockUser,
        avatar:
          "/media/negocios/11111111-1111-4111-8111-111111111111/profesional/22222222-2222-4222-8222-222222222222.webp",
      } as any;

      mockUserRepository.update.mockResolvedValue({ affected: 1 } as any);
      mockUserRepository.findOne.mockResolvedValue(updatedUser);

      const result = await service.updateProfile("user-123", updateData);

      expect(result.avatar).toBe(
        "/media/negocios/11111111-1111-4111-8111-111111111111/profesional/22222222-2222-4222-8222-222222222222.webp"
      );
    });

    it("debería permitir actualizar solo el teléfono", async () => {
      const updateData = { phone: "+573009876543" };

      const updatedUser = { ...mockUser, phone: "+573009876543" } as any;

      mockUserRepository.update.mockResolvedValue({ affected: 1 } as any);
      mockUserRepository.findOne.mockResolvedValue(updatedUser);

      const result = await service.updateProfile("user-123", updateData);

      expect(result.phone).toBe("+573009876543");
    });

    it("debería permitir actualizar el avatar", async () => {
      const updateData = {
        avatar:
          "/media/negocios/11111111-1111-4111-8111-111111111111/profesional/22222222-2222-4222-8222-222222222222.webp",
      };

      const updatedUser = {
        ...mockUser,
        avatar:
          "/media/negocios/11111111-1111-4111-8111-111111111111/profesional/22222222-2222-4222-8222-222222222222.webp",
      } as any;

      mockUserRepository.update.mockResolvedValue({ affected: 1 } as any);
      mockUserRepository.findOne.mockResolvedValue(updatedUser);

      const result = await service.updateProfile("user-123", updateData);

      expect(result.avatar).toBe(
        "/media/negocios/11111111-1111-4111-8111-111111111111/profesional/22222222-2222-4222-8222-222222222222.webp"
      );
    });

    it("debería actualizar múltiples campos simultáneamente", async () => {
      const updateData = {
        name: "Complete Update",
        phone: "+573001112223",
        avatar:
          "/media/negocios/11111111-1111-4111-8111-111111111111/profesional/33333333-3333-4333-8333-333333333333.webp",
      };

      const updatedUser = { ...mockUser, ...updateData } as any;

      mockUserRepository.update.mockResolvedValue({ affected: 1 } as any);
      mockUserRepository.findOne.mockResolvedValue(updatedUser);

      const result = await service.updateProfile("user-123", updateData);

      expect(result.name).toBe("Complete Update");
      expect(result.phone).toBe("+573001112223");
      expect(result.avatar).toBe(
        "/media/negocios/11111111-1111-4111-8111-111111111111/profesional/33333333-3333-4333-8333-333333333333.webp"
      );
    });

    it("no debería incluir el password en la respuesta", async () => {
      const updatedUser = { ...mockUser, name: "Test" } as any;

      mockUserRepository.update.mockResolvedValue({ affected: 1 } as any);
      mockUserRepository.findOne.mockResolvedValue(updatedUser);

      const result = await service.updateProfile("user-123", { name: "Test" });

      expect(result).not.toHaveProperty("password");
    });

    it("no debería incluir el password en la respuesta", async () => {
      const updatedUser = { ...mockUser, name: "Test" } as any;

      mockUserRepository.update.mockResolvedValue({ affected: 1 } as any);
      mockUserRepository.findOne.mockResolvedValue(updatedUser);

      const result = await service.updateProfile("user-123", { name: "Test" });

      expect(result).not.toHaveProperty("password");
    });
  });

  describe("deactivate", () => {
    it("debería desactivar el usuario correctamente", async () => {
      mockUserRepository.update.mockResolvedValue({ affected: 1 } as any);

      await service.deactivate("user-123");

      expect(mockUserRepository.update).toHaveBeenCalledWith("user-123", {
        active: false,
      });
    });

    it("debería manejar usuarios ya desactivados", async () => {
      mockUserRepository.update.mockResolvedValue({ affected: 0 } as any);

      await expect(service.deactivate("user-123")).resolves.not.toThrow();
    });
  });

  describe("getUserMemberships", () => {
    it("debería retornar membresías activas del usuario", async () => {
      mockMembershipRepository.find.mockResolvedValue([mockMembership]);

      const result = await service.getUserMemberships("user-123");

      expect(result).toEqual([
        {
          id: mockMembership.id,
          businessId: mockMembership.businessId,
          role: mockMembership.role,
          businessName: "",
        },
      ]);
      expect(mockMembershipRepository.find).toHaveBeenCalledWith({
        where: { userId: "user-123", active: true, acceptedAt: Not(IsNull()) },
      });
    });

    it("etiqueta cada membresía con el nombre que resuelve core", async () => {
      mockMembershipRepository.find.mockResolvedValue([mockMembership]);
      mockHttpUsers.enviar.mockResolvedValue([
        { id: mockMembership.businessId, name: "Salón Aurora" },
      ]);

      const [membresia] = await service.getUserMemberships("user-123");

      expect(membresia.businessName).toBe("Salón Aurora");
    });

    // El nombre es una etiqueta: quedarse sin la lista por no poder pintarla
    // sería peor que mostrarla sin nombre.
    it("devuelve las membresías aunque core no responda", async () => {
      mockMembershipRepository.find.mockResolvedValue([mockMembership]);
      mockHttpUsers.enviar.mockRejectedValue(new Error("core caído"));

      const result = await service.getUserMemberships("user-123");

      expect(result).toHaveLength(1);
      expect(result[0].businessName).toBe("");
    });

    it("debería retornar array vacío si no hay membresías", async () => {
      mockMembershipRepository.find.mockResolvedValue([]);

      const result = await service.getUserMemberships("user-123");

      expect(result).toEqual([]);
      expect(result).toHaveLength(0);
    });

    it("debería filtrar membresías inactivas", async () => {
      const inactiveMembership = { ...mockMembership, active: false };
      mockMembershipRepository.find.mockResolvedValue([mockMembership]);

      const result = await service.getUserMemberships("user-123");

      expect(result).not.toContainEqual(inactiveMembership);
    });

    it("debería retornar todas las membresías activas del usuario", async () => {
      const mockMemberships: any = [
        mockMembership,
        {
          ...mockMembership,
          id: "membership-456",
          businessId: "business-456",
          role: Role.ADMIN,
        },
      ];
      mockMembershipRepository.find.mockResolvedValue(mockMemberships);

      const result = await service.getUserMemberships("user-123");

      expect(result).toHaveLength(2);
      expect(result.map((m) => m.businessId)).toEqual([
        "business-123",
        "business-456",
      ]);
    });
  });

  describe("manejo de errores", () => {
    it("debería propagar errores del repositorio", async () => {
      mockUserRepository.findOne.mockRejectedValue(
        new Error("Database connection failed")
      );

      await expect(service.findById("user-123")).rejects.toThrow(
        "Database connection failed"
      );
    });

    it("avisa a las fichas con el nombre, el teléfono y el nacimiento actuales", async () => {
      mockUserRepository.update.mockResolvedValue({ affected: 1 } as any);
      mockUserRepository.findOne.mockResolvedValue({
        ...mockUser,
        birthDate: "1990-05-17",
      });

      await service.updateProfile("user-123", { birthDate: "1990-05-17" });

      expect(mockOutboxUsers.enqueue).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          eventType: "auth.user.profile-updated",
          aggregateId: "user-123",
          payload: {
            userId: "user-123",
            name: mockUser.name,
            phone: mockUser.phone,
            birthDate: "1990-05-17",
          },
        })
      );
    });

    it("debería manejar usuarios no encontrados en updateProfile", async () => {
      mockUserRepository.update.mockResolvedValue({ affected: 1 } as any);
      mockUserRepository.findOne.mockResolvedValue(null);

      await expect(
        service.updateProfile("non-existent", { name: "Test" })
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe("findByBusiness", () => {
    it("mapea las membresías a usuarios seguros con datos de membresía", async () => {
      mockMembershipRepository.find.mockResolvedValue([
        { ...mockMembership, user: mockUser, acceptedAt: null },
      ]);

      const result = await service.findByBusiness("business-123");

      expect(mockMembershipRepository.find).toHaveBeenCalledWith({
        where: { businessId: "business-123" },
        relations: ["user"],
      });
      expect(result[0]).toMatchObject({
        membershipId: "membership-123",
        role: Role.OWNER,
        membershipActive: true,
      });
      expect(result[0]).not.toHaveProperty("password");
    });
  });

  describe("findByIdAndBusiness", () => {
    it("devuelve el usuario con su rol cuando existe la membresía", async () => {
      mockMembershipRepository.findOne.mockResolvedValue({
        ...mockMembership,
        user: mockUser,
      });

      const result = await service.findByIdAndBusiness(
        "user-123",
        "business-123"
      );

      expect(result).toMatchObject({
        role: Role.OWNER,
        membershipId: "membership-123",
      });
    });

    it("lanza NotFound si no hay membresía", async () => {
      mockMembershipRepository.findOne.mockResolvedValue(null);

      await expect(
        service.findByIdAndBusiness("user-123", "business-123")
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe("createStaff", () => {
    const dto = {
      email: "nuevo@example.com",
      name: "Nuevo Staff",
      phone: "+573000000000",
      role: Role.ADMIN,
    } as CreateStaffDto;

    it("crea usuario y membresía cuando el email no existe", async () => {
      mockUserRepository.findOne.mockResolvedValue(null);
      mockUserRepository.create.mockReturnValue(mockUser);
      mockUserRepository.save.mockResolvedValue(mockUser);
      mockMembershipRepository.create.mockReturnValue(mockMembership);
      mockMembershipRepository.save.mockResolvedValue(mockMembership);
      mockAuditLogRepository.create.mockReturnValue({});
      mockAuditLogRepository.save.mockResolvedValue({});

      const result = await service.createStaff("business-123", dto, Role.OWNER);

      expect(mockUserRepository.save).toHaveBeenCalled();
      expect(mockMembershipRepository.save).toHaveBeenCalled();
      expect(result).toMatchObject({
        membershipId: "membership-123",
        role: Role.OWNER,
      });
    });

    const darDeAlta = async () => {
      mockUserRepository.findOne.mockResolvedValue(null);
      mockUserRepository.create.mockReturnValue(mockUser);
      mockUserRepository.save.mockResolvedValue(mockUser);
      mockMembershipRepository.create.mockReturnValue(mockMembership);
      mockMembershipRepository.save.mockResolvedValue(mockMembership);
      mockAuditLogRepository.create.mockReturnValue({});
      mockAuditLogRepository.save.mockResolvedValue({});
      await service.createStaff("business-123", dto, Role.OWNER);
    };

    // El admin no elige la contraseña de otro ni da su correo por bueno: la
    // cuenta nace sin una con la que entrar y sin confirmar.
    it("la cuenta nace sin contraseña usable y con el correo sin confirmar", async () => {
      await darDeAlta();

      expect(mockUserRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          password: "hash-inservible",
          emailVerified: false,
        })
      );
    });

    it("envía a la persona el enlace para elegir su contraseña", async () => {
      await darDeAlta();

      expect(mockAuthService.emitirAltaDeStaff).toHaveBeenCalledWith(
        expect.anything(),
        mockUser,
        "business-123"
      );
    });

    it("lanza Conflict si el email ya está registrado", async () => {
      mockUserRepository.findOne.mockResolvedValue(mockUser);

      await expect(
        service.createStaff("business-123", dto, Role.OWNER)
      ).rejects.toThrow(ConflictException);
    });

    it("un ADMIN no puede crear una cuenta con rol OWNER", async () => {
      await expect(
        service.createStaff(
          "business-123",
          { ...dto, role: Role.OWNER },
          Role.ADMIN
        )
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe("updateStaff", () => {
    const nonOwner = { ...mockMembership, role: Role.ADMIN };

    it("lanza NotFound si el usuario no pertenece al negocio", async () => {
      mockMembershipRepository.findOne.mockResolvedValue(null);

      await expect(
        service.updateStaff("user-123", "business-123", {
          name: "X",
        } as UpdateStaffDto)
      ).rejects.toThrow(NotFoundException);
    });

    it("lanza Conflict si el email ya lo usa otro usuario", async () => {
      mockMembershipRepository.findOne.mockResolvedValue(nonOwner);
      mockUserRepository.findOne.mockResolvedValue({
        ...mockUser,
        id: "otro-usuario",
      });

      await expect(
        service.updateStaff("user-123", "business-123", {
          email: "dup@example.com",
        } as UpdateStaffDto)
      ).rejects.toThrow(ConflictException);
    });

    it("devuelve el usuario sin tocar la BD cuando no hay cambios", async () => {
      mockMembershipRepository.findOne.mockResolvedValue(nonOwner);
      mockUserRepository.findOne.mockResolvedValue(mockUser);

      const result = await service.updateStaff(
        "user-123",
        "business-123",
        {} as UpdateStaffDto
      );

      expect(mockUserRepository.update).not.toHaveBeenCalled();
      expect(result).not.toHaveProperty("password");
    });

    it("actualiza los campos indicados dentro de una transacción", async () => {
      mockMembershipRepository.findOne.mockResolvedValue(nonOwner);
      mockUserRepository.findOne.mockResolvedValue(mockUser);
      mockUserRepository.update.mockResolvedValue({ affected: 1 } as never);
      mockAuditLogRepository.create.mockReturnValue({});
      mockAuditLogRepository.save.mockResolvedValue({});

      const result = await service.updateStaff("user-123", "business-123", {
        name: "Editado",
      } as UpdateStaffDto);

      expect(mockUserRepository.update).toHaveBeenCalledWith("user-123", {
        name: "Editado",
      });
      expect(result).not.toHaveProperty("password");
    });

    it("prohíbe editar la cuenta del dueño (OWNER)", async () => {
      mockMembershipRepository.findOne.mockResolvedValue(mockMembership); // OWNER

      await expect(
        service.updateStaff("user-123", "business-123", {
          name: "X",
        } as UpdateStaffDto)
      ).rejects.toThrow(ForbiddenException);
    });

    it("exige una membresía activa", async () => {
      mockMembershipRepository.findOne.mockResolvedValue(null);

      await expect(
        service.updateStaff("user-123", "business-123", {
          name: "X",
        } as UpdateStaffDto)
      ).rejects.toThrow(NotFoundException);
      expect(mockMembershipRepository.findOne).toHaveBeenCalledWith({
        where: { userId: "user-123", businessId: "business-123", active: true },
      });
    });

    // Cambiar el correo es cambiar la identidad de acceso: la cuenta queda sin
    // verificar, se cierran las sesiones y se manda verificación al correo nuevo.
    it("al cambiar el email lo deja sin verificar y reenvía verificación", async () => {
      mockMembershipRepository.findOne.mockResolvedValue(nonOwner);
      mockUserRepository.findOne.mockResolvedValue(mockUser);
      mockUserRepository.update.mockResolvedValue({ affected: 1 } as never);
      mockAuditLogRepository.create.mockReturnValue({});
      mockAuditLogRepository.save.mockResolvedValue({});

      await service.updateStaff("user-123", "business-123", {
        email: "nuevo@correo.com",
      } as UpdateStaffDto);

      expect(mockUserRepository.update).toHaveBeenCalledWith(
        "user-123",
        expect.objectContaining({
          email: "nuevo@correo.com",
          emailVerified: false,
        })
      );
      expect(mockTokenVersionStore.bumpVersion).toHaveBeenCalledWith(
        "user-123"
      );
      expect(mockAuthService.resendVerification).toHaveBeenCalledWith(
        mockUser.email
      );
    });

    it("no reverifica si el email no cambia", async () => {
      mockMembershipRepository.findOne.mockResolvedValue(nonOwner);
      mockUserRepository.findOne.mockResolvedValue(mockUser);
      mockUserRepository.update.mockResolvedValue({ affected: 1 } as never);
      mockAuditLogRepository.create.mockReturnValue({});
      mockAuditLogRepository.save.mockResolvedValue({});

      await service.updateStaff("user-123", "business-123", {
        email: mockUser.email,
        name: "Mismo correo",
      } as UpdateStaffDto);

      expect(mockAuthService.resendVerification).not.toHaveBeenCalled();
      expect(mockUserRepository.update).toHaveBeenCalledWith(
        "user-123",
        expect.not.objectContaining({ emailVerified: false })
      );
    });
  });

  describe("adminResetPassword", () => {
    it("lanza NotFound si no hay membresía", async () => {
      mockMembershipRepository.findOne.mockResolvedValue(null);

      await expect(
        service.adminResetPassword("user-123", "business-123")
      ).rejects.toThrow(NotFoundException);
    });

    it("prohíbe resetear la contraseña del dueño (OWNER)", async () => {
      mockMembershipRepository.findOne.mockResolvedValue(mockMembership); // OWNER

      await expect(
        service.adminResetPassword("user-123", "business-123")
      ).rejects.toThrow(ForbiddenException);
    });

    it("exige una membresía activa", async () => {
      mockMembershipRepository.findOne.mockResolvedValue({
        ...mockMembership,
        role: Role.RECEPTIONIST,
      });
      mockUserRepository.findOne.mockResolvedValue(mockUser);
      mockAuditLogRepository.create.mockReturnValue({});
      mockAuditLogRepository.save.mockResolvedValue({});

      await service.adminResetPassword("user-123", "business-123");

      expect(mockMembershipRepository.findOne).toHaveBeenCalledWith({
        where: { userId: "user-123", businessId: "business-123", active: true },
      });
    });

    // El admin ya no fija la contraseña: se envía un enlace al titular para que
    // la cambie él, y no se tocan ni el hash ni la versión de token todavía.
    it("envía el enlace de restablecimiento al correo del titular", async () => {
      mockMembershipRepository.findOne.mockResolvedValue({
        ...mockMembership,
        role: Role.RECEPTIONIST,
      });
      mockUserRepository.findOne.mockResolvedValue(mockUser);
      mockAuditLogRepository.create.mockReturnValue({});
      mockAuditLogRepository.save.mockResolvedValue({});

      const result = await service.adminResetPassword(
        "user-123",
        "business-123"
      );

      expect(mockAuthService.forgotPassword).toHaveBeenCalledWith(
        mockUser.email
      );
      expect(mockUserRepository.update).not.toHaveBeenCalled();
      expect(mockTokenVersionStore.bumpVersion).not.toHaveBeenCalled();
      expect(result.message).toContain("enlace");
    });
  });

  describe("updateStaff · cuentas compartidas", () => {
    const profesional = { ...mockMembership, role: Role.PROFESSIONAL };

    beforeEach(() => {
      mockMembershipRepository.findOne.mockResolvedValue(profesional);
      mockUserRepository.findOne.mockResolvedValue(mockUser);
    });

    it("no edita a quien trabaja también en otro negocio", async () => {
      mockMembershipRepository.find.mockResolvedValue([
        profesional,
        { ...profesional, id: "m-2", businessId: "otro-negocio" },
      ]);

      await expect(
        service.updateStaff("user-123", "business-123", {
          email: "atacante@example.com",
        })
      ).rejects.toThrow("Trabaja también en otro negocio");
      expect(mockUserRepository.update).not.toHaveBeenCalled();
    });

    it("no edita a quien es dueño de otro negocio", async () => {
      mockMembershipRepository.find.mockResolvedValue([
        profesional,
        {
          ...profesional,
          id: "m-2",
          businessId: "su-negocio",
          role: Role.OWNER,
        },
      ]);

      await expect(
        service.updateStaff("user-123", "business-123", { name: "Otro" })
      ).rejects.toThrow("Es dueño de un negocio");
    });
  });

  describe("toggleActive", () => {
    const nonOwner = { ...mockMembership, role: Role.PROFESSIONAL };

    it("lanza NotFound si no hay membresía", async () => {
      mockMembershipRepository.findOne.mockResolvedValue(null);

      await expect(
        service.toggleActive("user-123", "business-123", false)
      ).rejects.toThrow(NotFoundException);
    });

    it("prohíbe desactivar al dueño (OWNER)", async () => {
      mockMembershipRepository.findOne.mockResolvedValue(mockMembership); // OWNER

      await expect(
        service.toggleActive("user-123", "business-123", false)
      ).rejects.toThrow(ForbiddenException);
    });

    it("desactiva la membresía, no la cuenta, e invalida sesiones", async () => {
      mockMembershipRepository.findOne.mockResolvedValue(nonOwner);
      mockUserRepository.update.mockResolvedValue({ affected: 1 } as never);
      mockMembershipRepository.update.mockResolvedValue({
        affected: 1,
      } as never);
      mockAuditLogRepository.create.mockReturnValue({});
      mockAuditLogRepository.save.mockResolvedValue({});

      const result = await service.toggleActive(
        "user-123",
        "business-123",
        false
      );

      expect(mockMembershipRepository.update).toHaveBeenCalledWith(
        nonOwner.id,
        { active: false }
      );
      // La cuenta es global: desactivarla la sacaría de sus otros negocios.
      expect(mockUserRepository.update).not.toHaveBeenCalled();
      expect(mockTokenVersionStore.bumpVersion).toHaveBeenCalledWith(
        "user-123"
      );
      expect(result.message).toContain("desactivada");
    });

    it("al reactivar no toca la cuenta si tiene otras membresías", async () => {
      mockMembershipRepository.findOne.mockResolvedValue(nonOwner);
      mockMembershipRepository.count.mockResolvedValue(1);
      mockMembershipRepository.update.mockResolvedValue({
        affected: 1,
      } as never);
      mockAuditLogRepository.create.mockReturnValue({});
      mockAuditLogRepository.save.mockResolvedValue({});

      await service.toggleActive("user-123", "business-123", true);

      expect(mockMembershipRepository.update).toHaveBeenCalledWith(
        nonOwner.id,
        { active: true }
      );
      expect(mockUserRepository.update).not.toHaveBeenCalled();
    });

    it("reactiva la cuenta sin invalidar sesiones", async () => {
      mockMembershipRepository.findOne.mockResolvedValue(nonOwner);
      mockUserRepository.update.mockResolvedValue({ affected: 1 } as never);
      mockMembershipRepository.update.mockResolvedValue({
        affected: 1,
      } as never);
      mockAuditLogRepository.create.mockReturnValue({});
      mockAuditLogRepository.save.mockResolvedValue({});

      const result = await service.toggleActive(
        "user-123",
        "business-123",
        true
      );

      expect(mockUserRepository.update).toHaveBeenCalledWith("user-123", {
        active: true,
      });
      expect(mockTokenVersionStore.bumpVersion).not.toHaveBeenCalled();
      expect(result.message).toContain("activada");
    });

    it("busca la membresía sin exigir que esté activa", async () => {
      mockMembershipRepository.findOne.mockResolvedValue({
        ...nonOwner,
        active: false,
      });
      mockUserRepository.update.mockResolvedValue({ affected: 1 } as never);
      mockMembershipRepository.update.mockResolvedValue({
        affected: 1,
      } as never);
      mockAuditLogRepository.create.mockReturnValue({});
      mockAuditLogRepository.save.mockResolvedValue({});

      await service.toggleActive("user-123", "business-123", true);

      expect(mockMembershipRepository.findOne).toHaveBeenCalledWith({
        where: { userId: "user-123", businessId: "business-123" },
      });
    });
  });

  describe("configuración", () => {
    it("debería ser instanciable correctamente", () => {
      expect(service).toBeInstanceOf(UsersService);
    });

    it("debería tener los métodos necesarios", () => {
      expect(typeof service.findById).toBe("function");
      expect(typeof service.findByEmail).toBe("function");
      expect(typeof service.updateProfile).toBe("function");
      expect(typeof service.deactivate).toBe("function");
      expect(typeof service.getUserMemberships).toBe("function");
    });
  });
});

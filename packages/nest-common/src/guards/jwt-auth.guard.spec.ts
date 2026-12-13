import { Test, TestingModule } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import { UnauthorizedException } from "@nestjs/common";
import { JwtAuthGuard } from "./jwt-auth.guard";
import { IS_PUBLIC_KEY } from "../decorators/public.decorator";
import {
  TokenVersionStore,
  TOKEN_VERSION_DEFAULT,
} from "../security/token-version.store";

jest.mock("jsonwebtoken", () => ({
  ...jest.requireActual("jsonwebtoken"),
  verify: jest.fn(),
}));

import * as jwt from "jsonwebtoken";

describe("JwtAuthGuard", () => {
  let guard: JwtAuthGuard;
  let mockConfigService: jest.Mocked<ConfigService>;
  let mockReflector: jest.Mocked<Reflector>;
  let mockTokenVersionStore: jest.Mocked<TokenVersionStore>;

  const mockExecutionContext = (
    url: string,
    authHeader?: string,
    user?: any,
    businessId?: string
  ) => {
    const context = {
      getHandler: jest.fn(),
      getClass: jest.fn(),
      getType: jest.fn().mockReturnValue("http"),
      switchToHttp: jest.fn().mockReturnValue({
        getRequest: jest.fn().mockReturnValue({
          url,
          headers: {
            authorization: authHeader,
            ...(businessId ? { "x-business-id": businessId } : {}),
          },
          user,
        }),
      }),
    } as any;
    return context;
  };

  beforeEach(async () => {
    mockConfigService = {
      get: jest.fn((key: string) => {
        if (key === "JWT_SECRET")
          return "test-secret-with-sufficient-length-32!!";
        // Sin rotación en curso salvo que la prueba la abra.
        if (key === "JWT_SECRET_ANTERIOR") return undefined;
        return key;
      }),
    } as any;

    mockReflector = {
      getAllAndOverride: jest.fn(),
    } as any;

    mockTokenVersionStore = {
      getVersion: jest.fn().mockResolvedValue(TOKEN_VERSION_DEFAULT),
      consultarVersion: jest
        .fn()
        .mockResolvedValue({ conocida: true, version: TOKEN_VERSION_DEFAULT }),
      bumpVersion: jest.fn().mockResolvedValue(1),
    } as any;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        JwtAuthGuard,
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
        {
          provide: Reflector,
          useValue: mockReflector,
        },
        {
          provide: TokenVersionStore,
          useValue: mockTokenVersionStore,
        },
      ],
    }).compile();

    guard = module.get<JwtAuthGuard>(JwtAuthGuard);
  });

  describe("constructor", () => {
    it("debería crear instancia correctamente", () => {
      expect(guard).toBeInstanceOf(JwtAuthGuard);
    });
  });

  describe("canActivate - endpoints públicos", () => {
    it("debería permitir acceso a rutas públicas", async () => {
      mockReflector.getAllAndOverride.mockReturnValue(true);

      const context = mockExecutionContext("/public/route");

      expect(await guard.canActivate(context)).toBe(true);
    });

    it("debería permitir acceso a /health", async () => {
      mockReflector.getAllAndOverride.mockReturnValue(false);

      const context = mockExecutionContext("/health");

      expect(await guard.canActivate(context)).toBe(true);
    });

    it("debería permitir acceso a rutas /internal", async () => {
      mockReflector.getAllAndOverride.mockReturnValue(false);

      const context = mockExecutionContext("/internal/test");

      expect(await guard.canActivate(context)).toBe(true);
    });
  });

  describe("canActivate - autenticación", () => {
    const validToken = "valid.jwt.token";
    const mockDecoded = {
      sub: "user-123",
      email: "test@example.com",
      role: "CLIENT",
      businessId: "business-123",
      businessIds: ["business-123", "business-456"],
      tokenVersion: TOKEN_VERSION_DEFAULT,
    };

    beforeEach(() => {
      mockConfigService.get.mockImplementation((key) => {
        if (key === "JWT_SECRET")
          return "test-secret-with-sufficient-length-32!!";
        if (key === "JWT_SECRET_ANTERIOR") return undefined;
        return key;
      });
      mockTokenVersionStore.consultarVersion.mockResolvedValue({
        conocida: true,
        version: TOKEN_VERSION_DEFAULT,
      });
    });

    it("debería permitir acceso con token Bearer válido", async () => {
      (jwt.verify as jest.Mock).mockReturnValue(mockDecoded as any);

      const context = mockExecutionContext("/api/test", `Bearer ${validToken}`);

      expect(await guard.canActivate(context)).toBe(true);
      expect(context.switchToHttp().getRequest().user).toEqual({
        userId: "user-123",
        email: "test@example.com",
        role: "CLIENT",
        businessId: "business-123",
        businessIds: ["business-123", "business-456"],
        memberships: [],
      });
    });

    // Un mismo usuario puede ser dueño de un salón y profesional en otro: con
    // un único rol en el token, el segundo negocio hereda los permisos del
    // primero.
    it("usa el rol de la membresía del negocio de la petición", async () => {
      (jwt.verify as jest.Mock).mockReturnValue({
        ...mockDecoded,
        role: "OWNER",
        memberships: [
          { businessId: "business-123", role: "OWNER" },
          { businessId: "business-456", role: "PROFESSIONAL" },
        ],
      } as any);

      const context = mockExecutionContext(
        "/api/test",
        `Bearer ${validToken}`,
        undefined,
        "business-456"
      );

      await guard.canActivate(context);

      expect(context.switchToHttp().getRequest().user.role).toBe(
        "PROFESSIONAL"
      );
    });

    it("cae al rol del token si la petición no dice el negocio", async () => {
      (jwt.verify as jest.Mock).mockReturnValue({
        ...mockDecoded,
        role: "OWNER",
        memberships: [{ businessId: "business-123", role: "OWNER" }],
      } as any);

      const context = mockExecutionContext("/api/test", `Bearer ${validToken}`);

      await guard.canActivate(context);

      expect(context.switchToHttp().getRequest().user.role).toBe("OWNER");
    });

    it("SUPER_ADMIN conserva su rol en cualquier negocio", async () => {
      (jwt.verify as jest.Mock).mockReturnValue({
        ...mockDecoded,
        role: "SUPER_ADMIN",
        memberships: [{ businessId: "business-456", role: "PROFESSIONAL" }],
      } as any);

      const context = mockExecutionContext(
        "/api/test",
        `Bearer ${validToken}`,
        undefined,
        "business-456"
      );

      await guard.canActivate(context);

      expect(context.switchToHttp().getRequest().user.role).toBe("SUPER_ADMIN");
    });

    it("debería permitir acceso con token sin prefijo Bearer", async () => {
      (jwt.verify as jest.Mock).mockReturnValue(mockDecoded as any);

      const context = mockExecutionContext("/api/test", validToken);

      expect(await guard.canActivate(context)).toBe(true);
    });

    it("debería lanzar UnauthorizedException cuando no hay header de autorización", async () => {
      const context = mockExecutionContext("/api/test");

      await expect(guard.canActivate(context)).rejects.toThrow(
        UnauthorizedException
      );
      await expect(guard.canActivate(context)).rejects.toThrow(
        "Token no proporcionado"
      );
    });

    it("debería lanzar UnauthorizedException con token inválido", async () => {
      (jwt.verify as jest.Mock).mockImplementation(() => {
        throw new Error("Invalid token");
      });

      const context = mockExecutionContext("/api/test", "Bearer invalid-token");

      await expect(guard.canActivate(context)).rejects.toThrow(
        UnauthorizedException
      );
      await expect(guard.canActivate(context)).rejects.toThrow(
        "Token inválido o expirado"
      );
    });

    describe("rotación de JWT_SECRET", () => {
      const ACTUAL = "test-secret-with-sufficient-length-32!!";
      const ANTERIOR = "secreto-anterior-con-longitud-suficiente-32";

      beforeEach(() => {
        mockConfigService.get.mockImplementation(((key: string) =>
          key === "JWT_SECRET"
            ? ACTUAL
            : key === "JWT_SECRET_ANTERIOR"
              ? ANTERIOR
              : key) as never);
      });

      it("acepta un token firmado con el secreto anterior", async () => {
        (jwt.verify as jest.Mock).mockImplementation(
          (_token: string, secreto: string) => {
            if (secreto !== ANTERIOR) {
              throw new jwt.JsonWebTokenError("invalid signature");
            }
            return mockDecoded;
          }
        );

        await expect(
          guard.canActivate(mockExecutionContext("/api/test", "Bearer viejo"))
        ).resolves.toBe(true);
        expect(jwt.verify).toHaveBeenLastCalledWith("viejo", ANTERIOR, {
          algorithms: ["HS256"],
        });
      });

      it("un token caducado no se reintenta con el anterior", async () => {
        (jwt.verify as jest.Mock).mockReset().mockImplementation(() => {
          throw new jwt.TokenExpiredError("jwt expired", new Date());
        });

        await expect(
          guard.canActivate(mockExecutionContext("/api/test", "Bearer t"))
        ).rejects.toThrow("Token inválido o expirado");
        expect(jwt.verify).toHaveBeenCalledTimes(1);
      });

      it("un anterior débil impide arrancar igual que el actual", async () => {
        mockConfigService.get.mockImplementation(((key: string) =>
          key === "JWT_SECRET" ? ACTUAL : "corto") as never);

        await expect(
          guard.canActivate(mockExecutionContext("/api/test", "Bearer t"))
        ).rejects.toThrow("JWT_SECRET_ANTERIOR es demasiado corto");
      });
    });

    it("debería lanzar error cuando JWT_SECRET no está configurado", async () => {
      mockConfigService.get.mockReturnValue(undefined);

      const context = mockExecutionContext("/api/test", "Bearer token");

      await expect(guard.canActivate(context)).rejects.toThrow(
        "JWT_SECRET no está configurado"
      );
    });

    it("debería rechazar JWT_SECRET con valor por defecto débil (dev-jwt-secret-change-in-production)", async () => {
      mockConfigService.get.mockReturnValue(
        "dev-jwt-secret-change-in-production"
      );

      const context = mockExecutionContext("/api/test", "Bearer token");

      await expect(guard.canActivate(context)).rejects.toThrow(
        "tiene un valor por defecto inseguro"
      );
    });

    it("debería rechazar JWT_SECRET demasiado corto (< 16 caracteres)", async () => {
      mockConfigService.get.mockReturnValue("short");

      const context = mockExecutionContext("/api/test", "Bearer token");

      await expect(guard.canActivate(context)).rejects.toThrow(
        "es demasiado corto"
      );
    });

    it("debería extraer correctamente el token del header Bearer", async () => {
      (jwt.verify as jest.Mock).mockReturnValue(mockDecoded as any);

      const context = mockExecutionContext("/api/test", "Bearer my-jwt-token");

      await guard.canActivate(context);

      expect(jwt.verify).toHaveBeenCalledWith(
        "my-jwt-token",
        "test-secret-with-sufficient-length-32!!",
        { algorithms: ["HS256"] }
      );
    });

    it("debería pinear el algoritmo HS256 para prevenir alg-confusion", async () => {
      (jwt.verify as jest.Mock).mockReturnValue(mockDecoded as any);

      const context = mockExecutionContext("/api/test", "Bearer token");

      await guard.canActivate(context);

      const callArgs = (jwt.verify as jest.Mock).mock.calls.at(-1);
      expect(callArgs?.[2]).toEqual({ algorithms: ["HS256"] });
    });

    it("deja pasar una lectura cuando no se puede comprobar la revocación", async () => {
      (jwt.verify as jest.Mock).mockReturnValue({
        ...mockDecoded,
        tokenVersion: 2,
      } as any);
      mockTokenVersionStore.consultarVersion.mockResolvedValue({
        conocida: false,
      });
      // Ruta no marcada como verificable.
      mockReflector.getAllAndOverride.mockReturnValue(false);

      const context = mockExecutionContext("/api/test", "Bearer token");

      // Tumbar toda la aplicación por no poder consultar la caché sería peor
      // que el riesgo que evita.
      await expect(guard.canActivate(context)).resolves.toBe(true);
    });

    it("rechaza una acción sensible cuando no se puede comprobar la revocación", async () => {
      (jwt.verify as jest.Mock).mockReturnValue({
        ...mockDecoded,
        tokenVersion: 2,
      } as any);
      mockTokenVersionStore.consultarVersion.mockResolvedValue({
        conocida: false,
      });
      // @Public devuelve false y @SesionVerificable, true.
      mockReflector.getAllAndOverride.mockImplementation(
        (clave: unknown) => clave === "sesionVerificable"
      );

      const context = mockExecutionContext("/api/test", "Bearer token");

      await expect(guard.canActivate(context)).rejects.toThrow(
        "No se puede verificar la sesión"
      );
    });

    it("debería rechazar si tokenVersion no coincide (sesión invalidada)", async () => {
      (jwt.verify as jest.Mock).mockReturnValue({
        ...mockDecoded,
        tokenVersion: 0,
      } as any);
      mockTokenVersionStore.consultarVersion.mockResolvedValue({
        conocida: true,
        version: 1,
      });

      const context = mockExecutionContext("/api/test", "Bearer token");

      await expect(guard.canActivate(context)).rejects.toThrow(
        "Tu sesión ya no es válida"
      );
    });

    it("debería permitir acceso si tokenVersion coincide con Redis", async () => {
      (jwt.verify as jest.Mock).mockReturnValue({
        ...mockDecoded,
        tokenVersion: 2,
      } as any);
      mockTokenVersionStore.consultarVersion.mockResolvedValue({
        conocida: true,
        version: 2,
      });

      const context = mockExecutionContext("/api/test", "Bearer token");

      expect(await guard.canActivate(context)).toBe(true);
    });
  });

  describe("canActivate - integración con reflector", () => {
    it("debería leer metadatos IS_PUBLIC_KEY del handler", async () => {
      mockReflector.getAllAndOverride.mockReturnValue(true);

      const context = mockExecutionContext("/public/route");

      await guard.canActivate(context);

      expect(mockReflector.getAllAndOverride).toHaveBeenCalledWith(
        IS_PUBLIC_KEY,
        [context.getHandler(), context.getClass()]
      );
    });

    it("debería leer metadatos IS_PUBLIC_KEY de la clase si no está en el handler", async () => {
      mockReflector.getAllAndOverride.mockReturnValue(true);

      const context = mockExecutionContext("/public/route");

      const result = await guard.canActivate(context);

      expect(mockReflector.getAllAndOverride).toHaveBeenCalledWith(
        IS_PUBLIC_KEY,
        [context.getHandler(), context.getClass()]
      );
      expect(result).toBe(true);
    });
  });
});

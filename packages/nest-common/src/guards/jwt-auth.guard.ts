import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import * as jwt from "jsonwebtoken";
import { Membresia, Role } from "@beautyspot/shared-types";
import { IS_PUBLIC_KEY } from "../decorators/public.decorator";
import { SESION_VERIFICABLE_KEY } from "../decorators/sesion-verificable.decorator";
import { esContextoHttp } from "./http-context";
import { esRutaInterna } from "./internal-context";
import {
  secretosJwtVigentes,
  verificarConAlguno,
} from "../security/secretos-vigentes";
import {
  TokenVersionStore,
  TOKEN_VERSION_DEFAULT,
} from "../security/token-version.store";

/**
 * Verifica el JWT (HS256) de cada petición y publica el usuario en
 * `request.user`; deja pasar @Public, `/health` y las rutas `/internal`. Una
 * `tokenVersion` distinta de la almacenada cuenta como sesión revocada.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private configService: ConfigService,
    private reflector: Reflector,
    private readonly tokenVersionStore: TokenVersionStore
  ) {}

  /** Indica si la ruta exige poder comprobar que la sesión sigue vigente. */
  private exigeSesionVerificable(context: ExecutionContext): boolean {
    return (
      this.reflector.getAllAndOverride<boolean>(SESION_VERIFICABLE_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) === true
    );
  }

  /** Exige un token válido y vigente, salvo en las rutas públicas. */
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    if (!esContextoHttp(context)) return true;

    if (esRutaInterna(context, this.reflector)) return true;

    const request = context.switchToHttp().getRequest();
    if (request.url === "/health") return true;

    const authHeader = request.headers["authorization"];
    if (!authHeader) {
      throw new UnauthorizedException("Token no proporcionado");
    }

    const token = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7)
      : authHeader;

    // Durante una rotación vale también JWT_SECRET_ANTERIOR (DEPLOY.md).
    const secretos = secretosJwtVigentes(this.configService, "JWT_SECRET");

    let decoded: jwt.JwtPayload;
    try {
      decoded = verificarConAlguno(token, secretos);
    } catch {
      throw new UnauthorizedException("Token inválido o expirado");
    }

    if (decoded.sub) {
      const esperada = decoded.tokenVersion ?? TOKEN_VERSION_DEFAULT;
      const actual = await this.tokenVersionStore.consultarVersion(decoded.sub);

      if (!actual.conocida) {
        // No se pudo comprobar si la sesión sigue vigente. Se deja pasar salvo
        // en las acciones marcadas como verificables, donde actuar con una
        // sesión quizá revocada causa un daño que no se deshace.
        if (this.exigeSesionVerificable(context)) {
          throw new ServiceUnavailableException(
            "No se puede verificar la sesión en este momento; reintenta en unos segundos"
          );
        }
      } else if (actual.version !== esperada) {
        throw new UnauthorizedException(
          "Tu sesión ya no es válida: vuelve a iniciar sesión. Si tu cuenta fue desactivada, habla con el administrador del negocio."
        );
      }
    }

    const memberships = (decoded.memberships ?? []) as Membresia[];
    const negocio = request.headers["x-business-id"];

    request.user = {
      userId: decoded.sub,
      email: decoded.email,
      role: this.rolEnElNegocio(decoded, memberships, negocio),
      businessId: decoded.businessId,
      businessIds: decoded.businessIds,
      memberships,
    };
    return true;
  }

  /**
   * Rol que el usuario tiene en el negocio de la petición. Puede ser dueño de
   * un salón y profesional en otro, así que manda la membresía del negocio en
   * uso y el rol del token solo vale de defecto.
   */
  private rolEnElNegocio(
    decoded: jwt.JwtPayload,
    memberships: Membresia[],
    businessId: unknown
  ): unknown {
    if (decoded.role === Role.SUPER_ADMIN) return decoded.role;
    if (typeof businessId !== "string" || memberships.length === 0) {
      return decoded.role;
    }

    const membresia = memberships.find((m) => m.businessId === businessId);
    return membresia ? membresia.role : decoded.role;
  }
}

import { Injectable, ExecutionContext } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { Request } from "express";
import { ACCESS_COOKIE, leerCookie } from "../session/session-cookies";

/** Si la petición trae alguna credencial: la cookie de sesión o un Bearer. */
function traeCredencial(req: Request): boolean {
  return (
    leerCookie(req, ACCESS_COOKIE) !== undefined ||
    /^Bearer\s+\S/i.test(req.headers.authorization ?? "")
  );
}

/**
 * Autenticación opcional del gateway: si la petición trae un token válido,
 * adjunta el usuario, del que sale el negocio que se inyecta en
 * `x-business-id`; si no trae o no vale, sigue como anónima.
 *
 * Quién puede entrar a cada ruta lo decide el servicio que la tiene, con su
 * `JwtAuthGuard` global y `@Public()`: toda ruta sin `@Public()` exige token
 * allí, y una anónima o con el token caducado recibe 401 de él. Así no hay una
 * segunda lista de rutas públicas que mantener a la par en el gateway.
 */
@Injectable()
export class AuthGatewayGuard extends AuthGuard("jwt") {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    if (!traeCredencial(request)) return true;

    // passport adjunta lo que devuelva handleRequest y deja pasar.
    await super.canActivate(context);
    return true;
  }

  /**
   * Un token que no vale no adjunta usuario: la petición sigue sin negocio y
   * el servicio la trata como anónima. Así el login y la renovación funcionan
   * aunque el navegador aún lleve la cookie caducada.
   */
  handleRequest<TUser>(err: unknown, user: TUser): TUser | undefined {
    if (err || !user) return undefined;
    return user;
  }
}

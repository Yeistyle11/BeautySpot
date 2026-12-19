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
 * Autenticación opcional: con un token válido adjunta el usuario; si falta o
 * no vale, la petición sigue anónima y cada servicio decide con `@Public()`.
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

  /** Un token que no vale no adjunta usuario: la petición sigue anónima. */
  handleRequest<TUser>(err: unknown, user: TUser): TUser | undefined {
    if (err || !user) return undefined;
    return user;
  }
}

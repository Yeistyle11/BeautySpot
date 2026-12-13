import { Injectable } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { ExtractJwt, Strategy } from "passport-jwt";
import { ConfigService } from "@nestjs/config";
import type { Request } from "express";
import {
  secretosJwtVigentes,
  verificarConAlguno,
} from "@beautyspot/nest-common";
import { ACCESS_COOKIE, leerCookie } from "../session/session-cookies";

/** Toma el token de la cookie httpOnly de sesión, que es como viaja desde el navegador. */
function desdeCookie(req: Request): string | null {
  return leerCookie(req, ACCESS_COOKIE) ?? null;
}

/**
 * El secreto con que se firmó el token, entre los vigentes. passport-jwt
 * verifica con una sola clave, así que durante una rotación se elige aquí la
 * que corresponde; la caducidad la comprueba después passport.
 */
export function secretoDelToken(token: string, secretos: string[]): string {
  for (const secreto of secretos) {
    try {
      verificarConAlguno(token, [secreto], { ignoreExpiration: true });
      return secreto;
    } catch {
      // Firma de otro secreto: se prueba el siguiente.
    }
  }
  // Ninguno: passport fallará con el actual y responderá 401.
  return secretos[0];
}

/** Estrategia Passport que valida el JWT (firma y expiración) en el gateway. */
@Injectable()
export class JwtGatewayStrategy extends PassportStrategy(Strategy) {
  constructor(configService: ConfigService) {
    // Durante una rotación vale también JWT_SECRET_ANTERIOR. Se leen al
    // construir: un secreto ausente o débil impide arrancar.
    const secretos = secretosJwtVigentes(configService, "JWT_SECRET");
    super({
      // La cookie primero: es la vía del navegador. La cabecera Bearer sirve a
      // los clientes que no usan cookies (pruebas, integraciones, una app
      // móvil), que no están expuestos a XSS del mismo modo.
      jwtFromRequest: ExtractJwt.fromExtractors([
        desdeCookie,
        ExtractJwt.fromAuthHeaderAsBearerToken(),
      ]),
      ignoreExpiration: false,
      algorithms: ["HS256"],
      secretOrKeyProvider: (
        _req: Request,
        token: string,
        listo: (error: Error | null, secreto?: string) => void
      ) => listo(null, secretoDelToken(token, secretos)),
    });
  }

  /** Convierte el payload del token en el objeto `user` que se adjunta a la petición. */
  validate(payload: {
    sub: string;
    email: string;
    role: string;
    businessId?: string;
    businessIds?: string[];
  }) {
    return {
      userId: payload.sub,
      email: payload.email,
      role: payload.role,
      businessId: payload.businessId,
      businessIds: payload.businessIds,
    };
  }
}

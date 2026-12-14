import { INestApplication, RequestMethod } from "@nestjs/common";
import { METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import { ModulesContainer } from "@nestjs/core";
import * as jwt from "jsonwebtoken";
import { Role } from "@beautyspot/shared-types";
import { IS_INTERNAL_KEY } from "../decorators/internal.decorator";
import { IS_PUBLIC_KEY } from "../decorators/public.decorator";

/**
 * Piezas de las pruebas de aislamiento por HTTP: qué rutas con parámetros
 * expone una aplicación, un token como el que firma auth y una petición
 * contra la aplicación levantada. Cada servicio pone sus datos y su matriz.
 */

/** Una ruta tal como la declara su controlador (`/clients/:id`). */
export interface RutaConParametros {
  metodo: string;
  ruta: string;
}

const METODOS: Partial<Record<RequestMethod, string>> = {
  [RequestMethod.GET]: "GET",
  [RequestMethod.POST]: "POST",
  [RequestMethod.PATCH]: "PATCH",
  [RequestMethod.PUT]: "PUT",
  [RequestMethod.DELETE]: "DELETE",
};

const marcada = (clave: string, objetivo: object) =>
  Boolean(Reflect.getMetadata(clave, objetivo));

/**
 * Rutas con parámetros de los controladores que atiende un usuario: sin las
 * internas (`@Internal`) ni las públicas (`@Public`), que no van por negocio.
 */
export function rutasConParametros(
  app: Pick<INestApplication, "get">
): RutaConParametros[] {
  const rutas: RutaConParametros[] = [];
  for (const modulo of app.get(ModulesContainer).values()) {
    for (const envoltorio of modulo.controllers.values()) {
      const clase = envoltorio.metatype as
        | (new (...a: unknown[]) => unknown)
        | null;
      if (!clase) continue;
      if (marcada(IS_INTERNAL_KEY, clase) || marcada(IS_PUBLIC_KEY, clase))
        continue;
      const base = String(Reflect.getMetadata(PATH_METADATA, clase) ?? "");

      for (const nombre of Object.getOwnPropertyNames(clase.prototype)) {
        if (nombre === "constructor") continue;
        const manejador = (clase.prototype as Record<string, unknown>)[nombre];
        if (typeof manejador !== "function") continue;
        const sub: unknown = Reflect.getMetadata(PATH_METADATA, manejador);
        const metodo =
          METODOS[
            Reflect.getMetadata(METHOD_METADATA, manejador) as RequestMethod
          ];
        if (sub === undefined || !metodo) continue;
        if (
          marcada(IS_INTERNAL_KEY, manejador) ||
          marcada(IS_PUBLIC_KEY, manejador)
        )
          continue;

        const ruta = `/${[base, String(sub)].filter(Boolean).join("/")}`
          .replace(/\/+/g, "/")
          .replace(/\/$/, "");
        if (ruta.includes(":")) rutas.push({ metodo, ruta });
      }
    }
  }
  return rutas;
}

/** Token como el que firma auth, con el usuario dueño (o el rol dado) de un negocio. */
export function tokenDePrueba(
  secreto: string,
  datos: { usuario: string; negocio: string; rol?: Role }
): string {
  const rol = datos.rol ?? Role.OWNER;
  return jwt.sign(
    {
      sub: datos.usuario,
      email: `${datos.usuario}@prueba.local`,
      role: rol,
      businessId: datos.negocio,
      businessIds: [datos.negocio],
      memberships: [{ businessId: datos.negocio, role: rol }],
      tokenVersion: 0,
    },
    secreto,
    { algorithm: "HS256", expiresIn: "10m" }
  );
}

/** Status y error del sobre con que responde la aplicación. */
export async function pedirComo(
  base: string,
  peticion: {
    metodo: string;
    url: string;
    token: string;
    negocio: string;
    cuerpo?: unknown;
  }
): Promise<{ status: number; error: unknown }> {
  const respuesta = await fetch(`${base}${peticion.url}`, {
    method: peticion.metodo,
    headers: {
      Authorization: `Bearer ${peticion.token}`,
      "X-Business-Id": peticion.negocio,
      "Content-Type": "application/json",
    },
    body:
      peticion.metodo === "GET"
        ? undefined
        : JSON.stringify(peticion.cuerpo ?? {}),
  });
  const json = (await respuesta.json().catch(() => null)) as {
    error?: unknown;
  } | null;
  return { status: respuesta.status, error: json?.error };
}

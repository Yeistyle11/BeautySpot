import { applyDecorators } from "@nestjs/common";
import { Transform } from "class-transformer";
import { IsEmail } from "class-validator";

/**
 * Normaliza el correo antes de validarlo: recorta espacios y lo pasa a
 * minúsculas. El índice único de `users.email` distingue mayúsculas, así que sin
 * esto `A@x.com` y `a@x.com` serían dos cuentas; normalizar en la entrada deja
 * una sola forma canónica para alta, login y recuperación.
 */
export function EsEmailNormalizado(mensaje = "El email no es válido") {
  return applyDecorators(
    Transform(({ value }) =>
      typeof value === "string" ? value.trim().toLowerCase() : value
    ),
    IsEmail({}, { message: mensaje })
  );
}

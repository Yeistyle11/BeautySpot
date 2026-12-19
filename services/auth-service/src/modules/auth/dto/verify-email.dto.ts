import { IsString } from "class-validator";
import { EsContrasenaValida } from "./contrasena.decorator";

/**
 * Token del enlace de confirmación de correo y la contraseña de la cuenta,
 * que se elige al confirmar.
 */
export class VerifyEmailDto {
  @IsString()
  token!: string;

  @EsContrasenaValida()
  password!: string;
}

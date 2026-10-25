import { IsString } from "class-validator";
import { EsEmailNormalizado } from "./email.decorator";

/** Credenciales de inicio de sesión: email y contraseña. */
export class LoginDto {
  @EsEmailNormalizado()
  email!: string;

  @IsString()
  password!: string;
}

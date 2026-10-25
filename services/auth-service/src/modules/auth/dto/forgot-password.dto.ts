import { EsEmailNormalizado } from "./email.decorator";

/** Email al que enviar las instrucciones de recuperación de contraseña. */
export class ForgotPasswordDto {
  @EsEmailNormalizado()
  email!: string;
}

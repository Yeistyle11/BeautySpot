import { EsImagenSubida } from "@beautyspot/nest-common";
import { IsString, IsOptional, MinLength } from "class-validator";
import { EsEmailNormalizado } from "../../auth/dto/email.decorator";

/** Campos editables de un miembro del staff: nombre, email, teléfono y avatar. */
export class UpdateStaffDto {
  @IsOptional()
  @IsString()
  @MinLength(2, { message: "El nombre debe tener al menos 2 caracteres" })
  name?: string;

  @IsOptional()
  @EsEmailNormalizado("El email no es valido")
  email?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @EsImagenSubida()
  avatar?: string;
}

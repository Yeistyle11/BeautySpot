import { IsInt, IsUUID, Min } from "class-validator";
import { Type } from "class-transformer";

/** Puntos que se reservan para un intento de cobro de un negocio. */
export class ReservarPuntosDto {
  @IsUUID("4")
  businessId!: string;

  /** El intento de cobro: reservar dos veces el mismo descuenta una sola. */
  @IsUUID("4")
  solicitudId!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  puntos!: number;
}

/** El intento de cobro cuyos puntos reservados vuelven al cliente. */
export class DevolverPuntosDto {
  @IsUUID("4")
  businessId!: string;

  @IsUUID("4")
  solicitudId!: string;
}

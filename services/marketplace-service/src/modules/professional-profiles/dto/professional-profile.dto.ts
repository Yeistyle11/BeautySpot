import {
  IsString,
  IsOptional,
  IsArray,
  IsUrl,
  IsBoolean,
  MaxLength,
} from "class-validator";
import { Type } from "class-transformer";

class PortfolioItemDto {
  @IsUrl() url!: string;
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() category?: string;
}

/** Campos del perfil que el negocio puede editar: tagline, portafolio, redes y visibilidad. */
export class UpdateProfessionalProfileDto {
  @IsOptional() @IsString() @MaxLength(60) tagline?: string;

  @IsOptional()
  @IsArray()
  @Type(() => PortfolioItemDto)
  portfolio?: PortfolioItemDto[];

  @IsOptional() @IsString() socialInstagram?: string;

  @IsOptional() @IsBoolean() visibleOnProfile?: boolean;
}

/** Indica si el profesional debe mostrarse en el perfil público del negocio. */
export class ToggleProfessionalVisibilityDto {
  @IsBoolean() visibleOnProfile!: boolean;
}

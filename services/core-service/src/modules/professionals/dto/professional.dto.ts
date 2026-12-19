import {
  IsDateString,
  IsString,
  IsOptional,
  IsNumber,
  IsArray,
  IsBoolean,
  MaxLength,
  IsUUID,
} from "class-validator";

/** Datos para dar de alta un profesional: nombre, bio, categoría y especialidades. */
export class CreateProfessionalDto {
  @IsOptional() @IsString() branchId?: string;
  @IsOptional() @IsString() userId?: string;
  @IsString() @MaxLength(200) name!: string;
  @IsOptional() @IsString() @MaxLength(1000) bio?: string;
  @IsOptional() @IsString() @MaxLength(100) category?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsArray() specialties!: string[];
  @IsOptional() @IsNumber() yearsExp?: number;
  /** Foto subida desde el panel; `null` la quita. */
  @IsOptional() @IsString() @MaxLength(255) photo?: string | null;
}

/** Campos editables de un profesional (todos opcionales). */
export class UpdateProfessionalDto {
  @IsOptional() @IsString() branchId?: string;
  @IsOptional() @IsString() @MaxLength(200) name?: string;
  @IsOptional() @IsString() @MaxLength(1000) bio?: string;
  @IsOptional() @IsString() @MaxLength(100) category?: string;
  @IsOptional() @IsUUID() categoryId?: string;
  @IsOptional() @IsArray() specialties?: string[];
  @IsOptional() @IsNumber() yearsExp?: number;
  /** Foto subida desde el panel; `null` la quita. */
  @IsOptional() @IsString() @MaxLength(255) photo?: string | null;
  @IsOptional() @IsBoolean() active?: boolean;

  /**
   * Marca de la versión que se cargó al abrir el formulario. Si viene y la
   * ficha ya cambió, la escritura se rechaza en vez de pisar lo que otra
   * persona guardó mientras tanto.
   */
  @IsOptional()
  @IsDateString(
    {},
    { message: "La versión del profesional no es una fecha válida" }
  )
  updatedAt?: string;
}

/** Datos para asignar un servicio a un profesional, con precio/duración propios opcionales. */
export class AssignServiceDto {
  @IsString() serviceId!: string;
  @IsOptional() @IsNumber() customPrice?: number;
  @IsOptional() @IsNumber() customDuration?: number;
}

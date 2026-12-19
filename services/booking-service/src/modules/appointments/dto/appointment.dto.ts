import {
  ArrayNotEmpty,
  IsString,
  IsOptional,
  IsArray,
  IsNumber,
  IsUUID,
  IsEnum,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";
import { CancelReason } from "@beautyspot/shared-types";
import { EsFechaSola } from "@beautyspot/nest-common";
import { EsHoraDelDia } from "../../../common/es-hora-del-dia.decorator";

/** Servicio de la cita que atiende alguien distinto del titular. */
export class AsignacionDeServicioDto {
  @IsUUID() serviceId!: string;
  @IsUUID() professionalId!: string;
}

/** Datos para crear una cita: profesional, cliente, servicios, fecha y hora de inicio. */
export class CreateAppointmentDto {
  @IsUUID() professionalId!: string;
  @IsUUID() clientId!: string;
  /** Solo los ids: el precio y la duración los resuelve el backend contra el catálogo. */
  @IsArray()
  @ArrayNotEmpty()
  @IsUUID("4", { each: true })
  serviceIds!: string[];
  /** Quién atiende cada servicio; los que no se nombran los hace el titular. */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AsignacionDeServicioDto)
  asignaciones?: AsignacionDeServicioDto[];
  @EsFechaSola() date!: string;
  @EsHoraDelDia() startTime!: string;
  @IsOptional()
  @IsString()
  @MaxLength(1000, { message: "Las notas no pueden pasar de 1000 caracteres" })
  notes?: string;
  @IsOptional() @IsString() branchId?: string;
}

/**
 * Datos para registrar un walk-in: lo mismo que una cita, sin fecha. La pone el
 * servicio —el día en curso del negocio— porque un walk-in solo se anota el día
 * en que se atendió.
 */
export class WalkInDto {
  @IsUUID() professionalId!: string;
  @IsUUID() clientId!: string;
  @IsArray()
  @ArrayNotEmpty()
  @IsUUID("4", { each: true })
  serviceIds!: string[];
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AsignacionDeServicioDto)
  asignaciones?: AsignacionDeServicioDto[];
  /** Hora a la que se atendió, ya pasada. */
  @EsHoraDelDia() startTime!: string;
  @IsOptional()
  @IsString()
  @MaxLength(1000, { message: "Las notas no pueden pasar de 1000 caracteres" })
  notes?: string;
  @IsOptional() @IsString() branchId?: string;
}

/** Motivo de cancelación de una cita. */
/** Cancelación del propio cliente: el motivo lo fija el backend. */
export class CancelMineDto {
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: "La nota no puede pasar de 500 caracteres" })
  nota?: string;
}

export class CancelDto {
  @IsEnum(CancelReason, { message: "El motivo de cancelación no es válido" })
  motivo!: CancelReason;
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: "La nota no puede pasar de 500 caracteres" })
  nota?: string;
}

/** Nueva fecha y hora de inicio para reagendar una cita. */
export class RescheduleDto {
  @EsFechaSola() date!: string;
  @EsHoraDelDia() startTime!: string;
}

/** Profesional, día y duración de los que se piden los huecos libres. */
export class AvailabilityQueryDto {
  /** Profesional concreto; si se omite hace falta `businessId`. */
  @IsOptional() @IsUUID() professionalId?: string;
  /** Negocio entero: devuelve las franjas libres de cualquiera de su equipo. */
  @IsOptional() @IsUUID() businessId?: string;
  /** Acota esas franjas al equipo de una sede. Solo aplica con `businessId`. */
  @IsOptional() @IsUUID() branchId?: string;
  @EsFechaSola() date!: string;
  @Type(() => Number)
  @IsNumber()
  @Min(5)
  duration!: number;
}

import { IsString, IsIn, IsOptional } from "class-validator";
import { Role } from "@beautyspot/shared-types";

/** Roles que un administrador puede asignar; SUPER_ADMIN queda excluido a propósito. */
export const ASSIGNABLE_ROLES: readonly Role[] = [
  Role.OWNER,
  Role.ADMIN,
  Role.PROFESSIONAL,
  Role.RECEPTIONIST,
  Role.CLIENT,
];

/**
 * Quién puede conceder cada rol. El rol OWNER da el control del negocio (incluida
 * la facturación), así que solo el propio dueño o un Super Admin lo asignan; un
 * ADMIN no puede ascender a nadie —ni a sí mismo— a dueño.
 */
export function puedeAsignarRol(actorRole: Role, targetRole: Role): boolean {
  if (targetRole === Role.OWNER) {
    return actorRole === Role.OWNER || actorRole === Role.SUPER_ADMIN;
  }
  return true;
}

/** Datos para crear una membresía: usuario, negocio y rol a asignar. */
export class CreateMembershipDto {
  @IsString()
  userId!: string;

  @IsString()
  businessId!: string;

  @IsIn(ASSIGNABLE_ROLES, { message: "No se puede asignar el rol SUPER_ADMIN" })
  role!: Role;
}

/**
 * Alta de membresía pedida por otro servicio. Declara `invitedBy` en el propio
 * tipo: de una intersección, el ValidationPipe no recibe metadato utilizable.
 */
export class CrearMembresiaInternaDto extends CreateMembershipDto {
  @IsOptional()
  @IsString()
  invitedBy?: string;
}

/** Nuevo rol a asignar a una membresía existente. */
export class UpdateRoleDto {
  @IsIn(ASSIGNABLE_ROLES, { message: "No se puede asignar el rol SUPER_ADMIN" })
  role!: Role;
}

import {
  Controller,
  Post,
  Patch,
  Delete,
  Get,
  Param,
  Body,
} from "@nestjs/common";
import { MembershipsService, MembershipActor } from "./memberships.service";
import {
  Roles,
  BusinessId,
  CurrentUser,
  SesionVerificable,
  SkipBusinessScope,
  Internal,
} from "@beautyspot/nest-common";
import { Role } from "@beautyspot/shared-types";
import {
  CreateMembershipDto,
  CrearMembresiaInternaDto,
  UpdateRoleDto,
} from "./dto/membership.dto";

/** Endpoints de gestión de membresías para dueños y administradores de un negocio. */
@Controller("memberships")
export class MembershipsController {
  constructor(private readonly membershipsService: MembershipsService) {}

  /** Invita a un usuario a un negocio con un rol dado; queda pendiente de que lo acepte. */
  @Post()
  @Roles(Role.OWNER, Role.ADMIN, Role.SUPER_ADMIN)
  async create(
    @Body() dto: CreateMembershipDto,
    @CurrentUser("userId") userId: string,
    @CurrentUser("role") role: Role,
    @BusinessId() businessId: string
  ) {
    const actor: MembershipActor = { userId, role, businessId };
    // El SUPER_ADMIN puede crear membresías en cualquier negocio; el resto queda
    // acotado a su propio businessId.
    const targetBusinessId =
      role === Role.SUPER_ADMIN ? dto.businessId : businessId;
    // Una invitación no vincula a nadie hasta que el propio usuario la acepta.
    return this.membershipsService.create(
      {
        userId: dto.userId,
        businessId: targetBusinessId,
        role: dto.role,
        invitedBy: userId,
      },
      actor,
      true
    );
  }

  /** El usuario invitado acepta su membresía y pasa a formar parte del negocio. */
  @SesionVerificable()
  @SkipBusinessScope()
  @Post(":id/accept")
  async accept(@Param("id") id: string, @CurrentUser("userId") userId: string) {
    return this.membershipsService.accept(id, userId);
  }

  @SesionVerificable()
  @Patch(":id/role")
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  async updateRole(
    @Param("id") id: string,
    @Body() dto: UpdateRoleDto,
    @CurrentUser("userId") userId: string,
    @CurrentUser("role") role: Role,
    @BusinessId() businessId: string
  ) {
    const actor: MembershipActor = { userId, role, businessId };
    return this.membershipsService.updateRole(id, dto.role, actor);
  }

  /** Desactiva (da de baja) una membresía. */
  @SesionVerificable()
  @Delete(":id")
  @Roles(Role.OWNER, Role.SUPER_ADMIN)
  async deactivate(
    @Param("id") id: string,
    @CurrentUser("userId") userId: string,
    @CurrentUser("role") role: Role,
    @BusinessId() businessId: string
  ) {
    const actor: MembershipActor = { userId, role, businessId };
    await this.membershipsService.deactivate(id, actor);
    return { message: "Membresía desactivada" };
  }

  @Get("business/:businessId")
  @Roles(Role.OWNER, Role.ADMIN, Role.SUPER_ADMIN)
  async findByBusiness(
    @Param("businessId") targetBusinessId: string,
    @CurrentUser("userId") userId: string,
    @CurrentUser("role") role: Role,
    @BusinessId() businessId: string
  ) {
    const actor: MembershipActor = { userId, role, businessId };
    return this.membershipsService.findByBusiness(targetBusinessId, actor);
  }
}

/** Endpoint interno (servicio-a-servicio) para crear membresías sin control de rol del llamante. */
@Internal()
@Controller("internal/memberships")
export class InternalMembershipsController {
  constructor(private readonly membershipsService: MembershipsService) {}

  /**
   * Asegura una membresía a petición de otro microservicio (el dueño al
   * registrar su negocio); repetirla devuelve la que ya hay.
   */
  @Post()
  async create(@Body() dto: CrearMembresiaInternaDto) {
    return this.membershipsService.asegurar({
      userId: dto.userId,
      businessId: dto.businessId,
      role: dto.role,
      invitedBy: dto.invitedBy || dto.userId,
    });
  }

  /**
   * Quién trabaja en el negocio, para que otro servicio pueda dirigirse a ellos
   * —notification-service avisa aquí de las citas nuevas—. Devuelve solo el
   * identificador y el rol: quien llama no necesita los datos de la persona.
   */
  @Get("business/:businessId")
  async findByBusiness(@Param("businessId") businessId: string) {
    const membresias = await this.membershipsService.findByBusiness(businessId);
    return membresias.map((m) => ({ userId: m.userId, role: m.role }));
  }
}

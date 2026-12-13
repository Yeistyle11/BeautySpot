import { Controller, Get, Put, Param, Body } from "@nestjs/common";
import { ProfessionalProfilesService } from "./professional-profiles.service";
import {
  UpdateProfessionalProfileDto,
  ToggleProfessionalVisibilityDto,
} from "./dto/professional-profile.dto";
import { Roles, BusinessId, Internal } from "@beautyspot/nest-common";
import { Role } from "@beautyspot/shared-types";

/** Endpoints con los que el negocio edita el perfil público de sus profesionales. */
@Controller("professional-profiles")
export class ProfessionalProfilesController {
  constructor(private readonly service: ProfessionalProfilesService) {}

  @Put(":professionalId")
  @Roles(Role.OWNER, Role.ADMIN)
  async updateProfile(
    @Param("professionalId") professionalId: string,
    @Body() dto: UpdateProfessionalProfileDto,
    @BusinessId() businessId: string
  ) {
    return this.service.updateProfile(professionalId, businessId, dto);
  }

  /** Muestra u oculta al profesional en el perfil público del negocio. */
  @Put(":professionalId/visibility")
  @Roles(Role.OWNER, Role.ADMIN)
  async toggleVisibility(
    @Param("professionalId") professionalId: string,
    @Body() dto: ToggleProfessionalVisibilityDto,
    @BusinessId() businessId: string
  ) {
    return this.service.toggleVisibility(
      professionalId,
      businessId,
      dto.visibleOnProfile
    );
  }
}

/** Lecturas internas de los perfiles de profesionales. */
@Internal()
@Controller("internal/professional-profiles")
export class InternalProfessionalProfilesController {
  constructor(private readonly service: ProfessionalProfilesService) {}

  /** Lista los profesionales de un negocio (uso interno). */
  @Get("business/:businessId")
  async findByBusiness(@Param("businessId") businessId: string) {
    return this.service.findByBusiness(businessId);
  }

  /** Obtiene un perfil de profesional por id (uso interno). */
  @Get(":id")
  async findById(@Param("id") id: string) {
    return this.service.findById(id);
  }
}

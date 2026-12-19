import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { ServiceCategoriesService } from "./service-categories.service";
import {
  CreateServiceCategoryDto,
  UpdateServiceCategoryDto,
} from "./dto/service-category.dto";
import {
  Roles,
  BusinessId,
  ReordenarCatalogoDto,
  paginacionDeCatalogo,
} from "@beautyspot/nest-common";
import { Role } from "@beautyspot/shared-types";

/** Endpoints de categorías de servicios; la lectura la comparten todos los roles del negocio. */
@Controller("service-categories")
export class ServiceCategoriesController {
  constructor(private readonly service: ServiceCategoriesService) {}

  @Roles(Role.OWNER, Role.ADMIN, Role.SUPER_ADMIN)
  @Post()
  async create(
    @BusinessId() businessId: string,
    @Body() dto: CreateServiceCategoryDto
  ) {
    return this.service.create(businessId, dto);
  }

  /** Categorías de servicio del negocio, paginadas y filtrables por texto. */
  @Roles(
    Role.OWNER,
    Role.ADMIN,
    Role.SUPER_ADMIN,
    Role.PROFESSIONAL,
    Role.RECEPTIONIST
  )
  @Get()
  async findAll(
    @BusinessId() businessId: string,
    @Query("active") active?: string,
    @Query("search") search?: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string
  ) {
    if (page || limit) {
      return this.service.findPaginated(
        businessId,
        paginacionDeCatalogo(page, limit),
        active === "true" ? true : active === "false" ? false : undefined,
        search
      );
    }

    return this.service.findByBusiness(businessId, active !== "false");
  }

  @Roles(
    Role.OWNER,
    Role.ADMIN,
    Role.SUPER_ADMIN,
    Role.PROFESSIONAL,
    Role.RECEPTIONIST
  )
  @Get(":id")
  async findById(
    @Param("id", ParseUUIDPipe) id: string,
    @BusinessId() businessId: string
  ) {
    return this.service.findById(id, businessId);
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.SUPER_ADMIN)
  @Patch(":id")
  async update(
    @Param("id", ParseUUIDPipe) id: string,
    @BusinessId() businessId: string,
    @Body() dto: UpdateServiceCategoryDto
  ) {
    return this.service.update(id, businessId, dto);
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.SUPER_ADMIN)
  @Delete(":id")
  async remove(
    @Param("id", ParseUUIDPipe) id: string,
    @BusinessId() businessId: string
  ) {
    await this.service.remove(id, businessId);
    return { message: "Categoría de servicio desactivada" };
  }

  /** Alterna el estado activo/inactivo de una categoría de servicio. */
  @Roles(Role.OWNER, Role.ADMIN, Role.SUPER_ADMIN)
  @Patch(":id/toggle")
  async toggleActive(
    @Param("id", ParseUUIDPipe) id: string,
    @BusinessId() businessId: string
  ) {
    return this.service.toggleActive(id, businessId);
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.SUPER_ADMIN)
  @Post("reorder")
  async reorder(
    @BusinessId() businessId: string,
    @Body() body: ReordenarCatalogoDto
  ) {
    await this.service.reorder(businessId, body.items);
    return { message: "Orden actualizado" };
  }
}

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
import { CategoriesService } from "./categories.service";
import { CreateCategoryDto, UpdateCategoryDto } from "./dto/category.dto";
import {
  Roles,
  BusinessId,
  ReordenarCatalogoDto,
  paginacionDeCatalogo,
} from "@beautyspot/nest-common";
import { Role } from "@beautyspot/shared-types";

/** Endpoints de categorías de profesionales; la lectura la comparten todos los roles del negocio. */
@Controller("categories")
export class CategoriesController {
  constructor(private readonly service: CategoriesService) {}

  @Roles(Role.OWNER, Role.ADMIN, Role.SUPER_ADMIN)
  @Post()
  async create(
    @BusinessId() businessId: string,
    @Body() dto: CreateCategoryDto
  ) {
    return this.service.create(businessId, dto);
  }

  /** Categorías del negocio, paginadas y filtrables por texto. */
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

    // Sin paginación: listar todas las categorías del negocio.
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
    @Body() dto: UpdateCategoryDto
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
    return { message: "Categoría desactivada" };
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.SUPER_ADMIN)
  @Patch(":id/toggle")
  async toggleActive(
    @Param("id", ParseUUIDPipe) id: string,
    @BusinessId() businessId: string
  ) {
    return this.service.toggleActive(id, businessId);
  }

  /** Devuelve cuántos profesionales tiene asignados la categoría. */
  @Roles(Role.OWNER, Role.ADMIN, Role.SUPER_ADMIN)
  @Get(":id/professionals-count")
  async getProfessionalsCount(
    @Param("id", ParseUUIDPipe) id: string,
    @BusinessId() businessId: string
  ) {
    const count = await this.service.countProfessionals(id, businessId);
    return { count };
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

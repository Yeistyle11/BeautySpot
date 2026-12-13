import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import {
  OutboxService,
  InternalHttpClient,
  asegurarImagenPropia,
  imagenesQueSobran,
} from "@beautyspot/nest-common";
import { ImagesService } from "../images/images.service";
import { EventNames } from "@beautyspot/event-types";
import { metadataDePaginacion } from "@beautyspot/database";
import { In, Repository, DataSource, EntityManager } from "typeorm";
import { Business } from "../../entities/business.entity";
import { Branch } from "../../entities/branch.entity";
import { Service } from "../../entities/service.entity";
import { Professional } from "../../entities/professional.entity";
import { ServiceCategoryEntity } from "../../entities/service-category.entity";
import { ProfessionalCategoryEntity } from "../../entities/category.entity";
import { BusinessHours } from "../../entities/business-hours.entity";
import { plantillaDe, type PlantillaDeNegocio } from "./plantillas-por-tipo";
import {
  generateSlug,
  parsePaginationQuery,
  escapeLikePattern,
} from "@beautyspot/shared-utils";
import { IPaginatedResponse, Role } from "@beautyspot/shared-types";

/**
 * CRUD de negocios con control de acceso por tenant: cada llamante solo ve y
 * modifica su propio negocio, salvo SUPER_ADMIN que accede a todos.
 */
/** Quién puede dar de baja (o reactivar) un negocio. */
export const ROLES_QUE_DAN_DE_BAJA: Role[] = [Role.OWNER, Role.SUPER_ADMIN];

@Injectable()
export class BusinessesService {
  private readonly logger = new Logger(BusinessesService.name);

  constructor(
    @InjectRepository(Business)
    private readonly repo: Repository<Business>,
    @InjectRepository(Branch)
    private readonly branchRepo: Repository<Branch>,
    @InjectRepository(Service)
    private readonly serviceRepo: Repository<Service>,
    @InjectRepository(Professional)
    private readonly professionalRepo: Repository<Professional>,
    private readonly dataSource: DataSource,
    private readonly outbox: OutboxService,
    private readonly http: InternalHttpClient,
    private readonly images: ImagesService
  ) {}

  /**
   * Crea un negocio generando un slug único a partir del nombre, y lo siembra
   * según su tipo salvo que se pida en blanco.
   */
  async create(
    data: Partial<Business>,
    creadoPor = "",
    opciones: {
      sembrar?: boolean;
      /** Corre dentro de la transacción del alta; si falla, no se crea nada. */
      antesDeConfirmar?: (creado: Business) => Promise<void>;
    } = {}
  ): Promise<Business> {
    const slug = generateSlug(data.name!);
    const existing = await this.repo.findOne({ where: { slug } });
    if (existing) {
      throw new ConflictException(`El slug "${slug}" ya existe`);
    }

    const business = this.repo.create({ ...data, slug });
    // Sembrar es lo normal; empezar en blanco, una decisión de quien da de alta.
    const plantilla =
      opciones.sembrar === false ? null : plantillaDe(data.businessType);

    return this.dataSource.transaction(async (manager) => {
      const creado = await manager.getRepository(Business).save(business);

      if (plantilla) await this.sembrar(manager, creado.id, plantilla);

      await this.outbox.enqueue(manager, {
        eventType: EventNames.CORE_BUSINESS_CREATED,
        aggregateType: "business",
        aggregateId: creado.id,
        payload: {
          businessId: creado.id,
          slug: creado.slug,
          name: creado.name,
          businessType: creado.businessType,
          ownerId: creadoPor,
        },
      });

      if (opciones.antesDeConfirmar) await opciones.antesDeConfirmar(creado);

      return creado;
    });
  }

  /**
   * Deja el negocio nuevo con catálogo y horario, en la misma transacción que
   * su alta: o nace entero o no nace. Nada de lo sembrado se marca como tal; el
   * dueño lo edita y lo borra como si lo hubiera escrito él.
   */
  private async sembrar(
    manager: EntityManager,
    businessId: string,
    plantilla: PlantillaDeNegocio
  ): Promise<void> {
    const categorias = await manager.getRepository(ServiceCategoryEntity).save(
      plantilla.categoriasDeServicio.map((name, orden) =>
        manager.getRepository(ServiceCategoryEntity).create({
          businessId,
          name,
          sortOrder: orden,
        })
      )
    );
    const porNombre = new Map(categorias.map((c) => [c.name, c]));

    await manager
      .getRepository(ProfessionalCategoryEntity)
      .save(
        plantilla.categoriasDeProfesional.map((name, orden) =>
          manager
            .getRepository(ProfessionalCategoryEntity)
            .create({ businessId, name, sortOrder: orden })
        )
      );

    await manager.getRepository(Service).save(
      plantilla.servicios.map((servicio) =>
        manager.getRepository(Service).create({
          businessId,
          name: servicio.name,
          description: "",
          price: servicio.price,
          duration: servicio.duration,
          // El nombre y el vínculo con la categoría: la ficha enseña el
          // nombre y el filtro del panel usa el identificador.
          category: servicio.category,
          categoryId: porNombre.get(servicio.category)?.id,
        })
      )
    );

    await manager
      .getRepository(BusinessHours)
      .save(
        plantilla.horario.map((tramo) =>
          manager.getRepository(BusinessHours).create({ businessId, ...tramo })
        )
      );
  }

  /**
   * Alta de negocio por parte de quien lo va a regentar: crea el negocio y
   * pide a auth-service su membresia de OWNER.
   */
  async createWithOwner(
    data: Partial<Business>,
    ownerId: string,
    opciones: { sembrar?: boolean } = {}
  ): Promise<Business> {
    // La membresía se pide antes de confirmar el alta: si auth no la crea, el
    // negocio, lo sembrado y su evento se deshacen juntos con la transacción.
    return this.create(data, ownerId, {
      ...opciones,
      antesDeConfirmar: async (creado) => {
        try {
          await this.http.enviar("auth", "/internal/memberships", {
            userId: ownerId,
            businessId: creado.id,
            role: Role.OWNER,
          });
        } catch (error) {
          this.logger.error(
            `No se pudo crear la membresía OWNER del negocio ${creado.id}`,
            error instanceof Error ? error.stack : undefined
          );
          throw error;
        }
      },
    });
  }

  /**
   * Lista negocios con el sobre `{ data, meta }` del helper `paginate`.
   * SUPER_ADMIN ve todos; el resto, los de su businessId.
   */
  async findAll(
    query: Record<string, unknown>,
    callerBusinessId?: string,
    callerRole?: Role
  ): Promise<IPaginatedResponse<Business>> {
    const params = parsePaginationQuery(query, [
      "createdAt",
      "updatedAt",
      "name",
      "city",
      "active",
    ]);
    const qb = this.repo.createQueryBuilder("b");

    // Los llamantes que no son SUPER_ADMIN quedan acotados a su propio negocio.
    if (callerRole !== Role.SUPER_ADMIN && callerBusinessId) {
      qb.andWhere("b.id = :bid", { bid: callerBusinessId });
    }

    if (query.city)
      qb.andWhere("b.city ILIKE :city", {
        city: `%${escapeLikePattern(String(query.city))}%`,
      });
    if (query.businessType)
      qb.andWhere("b.business_type = :type", { type: query.businessType });
    if (query.active !== undefined)
      qb.andWhere("b.active = :active", { active: query.active === "true" });
    if (params.search) {
      const escaped = escapeLikePattern(params.search);
      qb.andWhere("(b.name ILIKE :search OR b.description ILIKE :search)", {
        search: `%${escaped}%`,
      });
    }

    qb.orderBy(`b.${params.sort}`, params.order)
      .skip(params.offset)
      .take(params.limit);

    const [data, total] = await qb.getManyAndCount();
    await this.adjuntarColecciones(data);

    // El sobre lo arma el helper: las colecciones se adjuntan a la página ya
    // traída.
    return { data, meta: metadataDePaginacion(params, total) };
  }

  /**
   * Carga sedes, servicios y profesionales de los negocios de la página, cada
   * colección en su propia consulta por lote.
   */
  private async adjuntarColecciones(negocios: Business[]): Promise<void> {
    if (negocios.length === 0) return;
    const ids = negocios.map((n) => n.id);

    const [branches, services, professionals] = await Promise.all([
      this.branchRepo.find({ where: { businessId: In(ids) } }),
      this.serviceRepo.find({ where: { businessId: In(ids) } }),
      this.professionalRepo.find({ where: { businessId: In(ids) } }),
    ]);

    const porNegocio = <T extends { businessId: string }>(filas: T[]) => {
      const mapa = new Map<string, T[]>();
      for (const fila of filas) {
        const acumulado = mapa.get(fila.businessId);
        if (acumulado) acumulado.push(fila);
        else mapa.set(fila.businessId, [fila]);
      }
      return mapa;
    };

    const sedesPorNegocio = porNegocio(branches);
    const serviciosPorNegocio = porNegocio(services);
    const profesionalesPorNegocio = porNegocio(professionals);

    for (const negocio of negocios) {
      negocio.branches = sedesPorNegocio.get(negocio.id) ?? [];
      negocio.services = serviciosPorNegocio.get(negocio.id) ?? [];
      negocio.professionals = profesionalesPorNegocio.get(negocio.id) ?? [];
    }
  }

  /**
   * Obtiene un negocio por id. Verifica ownership salvo SUPER_ADMIN.
   */
  async findById(
    id: string,
    callerBusinessId?: string,
    callerRole?: Role
  ): Promise<Business> {
    const business = await this.repo.findOne({
      where: { id },
      relations: {
        branches: true,
        services: true,
        professionals: true,
        configs: true,
        hours: true,
      },
      // Una consulta por colección: son cinco uno-a-muchos hermanas, y unidas
      // multiplican sus filas entre sí.
      relationLoadStrategy: "query",
    });

    if (!business) throw new NotFoundException("Negocio no encontrado");
    this.assertOwnership(business.id, callerBusinessId, callerRole);
    return business;
  }

  /**
   * Obtiene un negocio por slug. Verifica ownership salvo SUPER_ADMIN.
   * Internal callers (sin callerBusinessId) bypass el check.
   */
  async findBySlug(
    slug: string,
    callerBusinessId?: string,
    callerRole?: Role
  ): Promise<Business> {
    const business = await this.repo.findOne({
      where: { slug },
      relations: {
        branches: true,
        services: true,
        professionals: true,
      },
      relationLoadStrategy: "query",
    });

    if (!business)
      throw new NotFoundException(`Negocio "${slug}" no encontrado`);
    if (callerBusinessId !== undefined) {
      this.assertOwnership(business.id, callerBusinessId, callerRole);
    }
    return business;
  }

  /** Nombre de cada negocio pedido, para etiquetar listas de otros servicios. */
  async namesByIds(ids: string[]): Promise<{ id: string; name: string }[]> {
    if (ids.length === 0) return [];

    const negocios = await this.repo.find({
      where: { id: In([...new Set(ids)]) },
      select: ["id", "name"],
    });

    return negocios.map((n) => ({ id: n.id, name: n.name }));
  }

  /** Actualiza un negocio tras verificar el acceso del llamante. */
  async update(
    id: string,
    data: Partial<Business>,
    callerBusinessId?: string,
    callerRole?: Role
  ): Promise<Business> {
    // Dar de baja o de alta el negocio es del dueño: el ADMIN lo gestiona,
    // pero no decide si existe.
    if (
      data.active !== undefined &&
      callerRole !== undefined &&
      !ROLES_QUE_DAN_DE_BAJA.includes(callerRole)
    ) {
      throw new ForbiddenException(
        "Solo el dueño puede activar o dar de baja el negocio"
      );
    }
    const previo = await this.findById(id, callerBusinessId, callerRole);
    asegurarImagenPropia(data.logo, previo.logo, id);
    asegurarImagenPropia(data.coverImage, previo.coverImage, id);

    await this.dataSource.transaction(async (manager) => {
      await manager
        .getRepository(Business)
        .update(id, data as Parameters<typeof this.repo.update>[1]);

      await this.outbox.enqueue(manager, {
        eventType: EventNames.CORE_BUSINESS_UPDATED,
        aggregateType: "business",
        aggregateId: id,
        payload: {
          businessId: id,
          slug: previo.slug,
          changes: data as Record<string, unknown>,
        },
      });
    });

    const actualizado = await this.findById(id, callerBusinessId, callerRole);
    await this.images.descartar(
      imagenesQueSobran(
        [previo.logo, previo.coverImage],
        [actualizado.logo, actualizado.coverImage]
      ),
      id
    );
    return actualizado;
  }

  /** Logo y portada del negocio, que el escaparate copia al crearse. */
  async imagenes(
    id: string
  ): Promise<{ logo: string | null; coverImage: string | null }> {
    const negocio = await this.repo.findOne({
      where: { id },
      select: ["id", "logo", "coverImage"],
    });
    if (!negocio) throw new NotFoundException("Negocio no encontrado");
    return {
      logo: negocio.logo ?? null,
      coverImage: negocio.coverImage ?? null,
    };
  }

  /** Da de baja (baja lógica) un negocio tras verificar el acceso del llamante. */
  async deactivate(
    id: string,
    callerBusinessId?: string,
    callerRole?: Role
  ): Promise<void> {
    await this.findById(id, callerBusinessId, callerRole);
    await this.repo.update(id, { active: false });
  }

  /**
   * Verifica que el llamante tiene acceso al negocio. Un llamante sin negocio
   * pasa de largo, como llegan las rutas internas, y se registra.
   */
  private assertOwnership(
    businessId: string,
    callerBusinessId?: string,
    callerRole?: Role
  ): void {
    if (callerRole === Role.SUPER_ADMIN) return;

    if (callerBusinessId === undefined) {
      if (callerRole !== undefined) {
        this.logger.warn(
          `Acceso al negocio ${businessId} con rol ${callerRole} y sin negocio resuelto`
        );
      }
      return;
    }

    if (businessId !== callerBusinessId) {
      throw new ForbiddenException("No tienes acceso a este negocio");
    }
  }
}

import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import {
  TenantCrudService,
  asegurarImagenPropia,
} from "@beautyspot/nest-common";
import { Repository } from "typeorm";
import { Service } from "../../entities/service.entity";
import { ServiceCategoriesService } from "../service-categories/service-categories.service";

/** CRUD del catálogo de servicios ofertados por un negocio. */
@Injectable()
export class ServicesService extends TenantCrudService<Service> {
  constructor(
    @InjectRepository(Service) repo: Repository<Service>,
    private readonly categories: ServiceCategoriesService
  ) {
    super(repo, "Servicio no encontrado");
  }

  /** Comprueba que la categoría pertenece al negocio antes de asociarla. */
  private async validarCategoria(
    categoryId: string | undefined,
    businessId: string
  ): Promise<void> {
    if (!categoryId) return;
    await this.categories.findById(categoryId, businessId);
  }

  /**
   * Crea un servicio en el catálogo del negocio. La descripción y la categoría
   * son opcionales para quien da de alta, pero sus columnas no admiten nulo: lo
   * que no se rellena se guarda vacío.
   */
  async create(businessId: string, data: Partial<Service>): Promise<Service> {
    await this.validarCategoria(data.categoryId, businessId);
    this.validarProcesado(data);
    // Solo imágenes subidas por el negocio: una URL externa haría de píxel de
    // seguimiento para quien mira el catálogo.
    asegurarImagenPropia(data.image, null, businessId);
    const service = this.repo.create({
      ...data,
      description: data.description ?? "",
      category: data.category ?? "",
      businessId,
    });
    return this.repo.save(service);
  }

  /** Lista los servicios del negocio (opcionalmente solo los activos), agrupados por categoría. */
  async findByBusiness(
    businessId: string,
    activeOnly = false
  ): Promise<Service[]> {
    const where: Record<string, unknown> = { businessId };
    if (activeOnly) where.active = true;
    return this.repo.find({ where, order: { category: "ASC", name: "ASC" } });
  }

  /**
   * Actualiza los datos de un servicio, validando antes su categoría. Con
   * `updatedAtEsperado` la escritura se rechaza si el servicio cambió desde que
   * se cargó: el formulario manda el precio y la duración enteros.
   */
  async update(
    id: string,
    businessId: string,
    data: Partial<Service>,
    updatedAtEsperado?: Date
  ): Promise<Service> {
    await this.validarCategoria(data.categoryId, businessId);
    // La invariante se comprueba sobre lo guardado fusionado con lo enviado.
    const actual = await this.findById(id, businessId);
    this.validarProcesado({ ...actual, ...data });
    asegurarImagenPropia(data.image, actual.image, businessId);
    return super.update(id, businessId, data, updatedAtEsperado);
  }

  /** La ventana de procesado tiene que ser una pareja y caber en la duración. */
  private validarProcesado(data: Partial<Service>): void {
    const desde = data.procesadoDesde ?? null;
    const minutos = data.procesadoMinutos ?? null;

    if ((desde === null) !== (minutos === null)) {
      throw new BadRequestException(
        "El tiempo de procesado necesita el minuto en que empieza y cuánto dura"
      );
    }
    if (desde === null || minutos === null) return;

    if (desde + minutos > (data.duration ?? 0)) {
      throw new BadRequestException(
        "El tiempo de procesado no cabe dentro de la duración del servicio"
      );
    }
  }

  /** Da de baja (baja lógica) un servicio del catálogo. */
  async softDelete(id: string, businessId: string): Promise<void> {
    const { affected } = await this.repo.update(
      { id, businessId },
      { active: false }
    );
    if (!affected) throw new NotFoundException("Servicio no encontrado");
  }
}

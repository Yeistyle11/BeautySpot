import {
  Injectable,
  ConflictException,
  BadRequestException,
  NotFoundException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import {
  InternalHttpClient,
  OutboxService,
  TenantCrudService,
  asegurarImagenPropia,
  esViolacionDeUnicidad,
  imagenesQueSobran,
  rechazarSiOtroGuardoAntes,
} from "@beautyspot/nest-common";
import {
  EventNames,
  type ProfessionalUpdatedPayload,
} from "@beautyspot/event-types";
import { Repository, DataSource, EntityManager } from "typeorm";
import type { QueryDeepPartialEntity } from "typeorm/query-builder/QueryPartialEntity";
import { Professional } from "../../entities/professional.entity";
import { CategoriesService } from "../categories/categories.service";
import { ProfessionalService } from "../../entities/professional-service.entity";
import { Service } from "../../entities/service.entity";
import { ImagesService } from "../images/images.service";

/**
 * Gestiona el equipo de profesionales de un negocio: su ficha, los servicios
 * que presta cada uno y el vínculo con una cuenta de usuario.
 */
@Injectable()
export class ProfessionalsService extends TenantCrudService<Professional> {
  constructor(
    @InjectRepository(Professional)
    repo: Repository<Professional>,
    @InjectRepository(ProfessionalService)
    private readonly psRepo: Repository<ProfessionalService>,
    @InjectRepository(Service)
    private readonly serviceRepo: Repository<Service>,
    private readonly http: InternalHttpClient,
    private readonly categories: CategoriesService,
    private readonly dataSource: DataSource,
    private readonly outbox: OutboxService,
    private readonly images: ImagesService
  ) {
    super(repo, "Profesional no encontrado");
  }

  /** Comprueba que la categoría pertenece al negocio antes de asociarla. */
  private async validarCategoria(
    categoryId: string | undefined,
    businessId: string
  ): Promise<void> {
    if (!categoryId) return;
    await this.categories.findById(categoryId, businessId);
  }

  async create(
    businessId: string,
    data: Partial<Professional>
  ): Promise<Professional> {
    await this.validarCategoria(data.categoryId, businessId);
    asegurarImagenPropia(data.photo, null, businessId);
    const professional = this.repo.create({ ...data, businessId });

    return this.dataSource.transaction(async (manager) => {
      const creado = await manager
        .getRepository(Professional)
        .save(professional);

      await this.outbox.enqueue(manager, {
        eventType: EventNames.CORE_PROFESSIONAL_CREATED,
        aggregateType: "professional",
        aggregateId: creado.id,
        payload: {
          professionalId: creado.id,
          businessId,
          name: creado.name,
          specialties: creado.specialties ?? [],
        },
      });

      return creado;
    });
  }

  /** Lista los profesionales del negocio (por defecto solo los activos). */
  async findByBusiness(
    businessId: string,
    activeOnly = true,
    branchId?: string
  ): Promise<Professional[]> {
    const where: Record<string, unknown> = { businessId };
    if (activeOnly) where.active = true;
    if (branchId) where.branchId = branchId;
    return this.repo.find({ where, order: { createdAt: "ASC" as const } });
  }

  /**
   * Actualiza la ficha de un profesional, la publica por el outbox y borra del
   * almacén la foto que deja de usarse. Con `updatedAtEsperado`, responde 409
   * si otra persona la guardó después de esa versión.
   */
  async update(
    id: string,
    businessId: string,
    data: Partial<Professional>,
    updatedAtEsperado?: Date
  ): Promise<Professional> {
    const previo = await this.findById(id, businessId);
    await this.validarCategoria(data.categoryId, businessId);
    asegurarImagenPropia(data.photo, previo.photo, businessId);

    const actualizado = await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Professional);
      if (updatedAtEsperado) {
        // El bloqueo sostiene la fila entre el cotejo y la escritura.
        const actual = await repo.findOne({
          where: { id, businessId },
          lock: { mode: "pessimistic_write" },
        });
        if (!actual) throw new NotFoundException("Profesional no encontrado");
        rechazarSiOtroGuardoAntes(actual.updatedAt, updatedAtEsperado);
      }
      // `Partial<Professional>` incluye sus relaciones y métodos, que `update`
      // no admite; lo que llega son solo columnas, validadas por el DTO.
      await repo.update(
        { id, businessId },
        data as QueryDeepPartialEntity<Professional>
      );
      const guardado = await repo.findOne({ where: { id, businessId } });
      if (!guardado) throw new NotFoundException("Profesional no encontrado");

      await this.publicarFicha(manager, guardado, businessId);
      return guardado;
    });

    await this.images.descartar(
      imagenesQueSobran([previo.photo], [actualizado.photo]),
      businessId
    );
    return actualizado;
  }

  /**
   * Publica la ficha tal como queda, con si sigue activo: el escaparate crea,
   * actualiza u oculta el perfil a partir de este evento.
   */
  private async publicarFicha(
    manager: EntityManager,
    profesional: Professional,
    businessId: string
  ): Promise<void> {
    const payload: ProfessionalUpdatedPayload = {
      professionalId: profesional.id,
      businessId,
      name: profesional.name,
      photo: profesional.photo ?? null,
      active: profesional.active,
      specialties: profesional.specialties ?? [],
    };
    await this.outbox.enqueue(manager, {
      eventType: EventNames.CORE_PROFESSIONAL_UPDATED,
      aggregateType: "professional",
      aggregateId: profesional.id,
      payload: { ...payload },
    });
  }

  /** Da de baja al profesional y lo publica, para que deje de verse en el escaparate. */
  override async deactivate(id: string, businessId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(Professional);
      await repo.update({ id, businessId }, { active: false });
      const guardado = await repo.findOne({ where: { id, businessId } });
      if (!guardado) throw new NotFoundException("Profesional no encontrado");
      await this.publicarFicha(manager, guardado, businessId);
    });
  }

  /** Asigna un servicio a un profesional, con precio/duración propios opcionales. */
  async assignService(
    professionalId: string,
    serviceId: string,
    businessId: string,
    customPrice?: number,
    customDuration?: number
  ): Promise<ProfessionalService> {
    // Profesional y servicio, los dos del negocio del llamante.
    await this.findById(professionalId, businessId);
    await this.validarServicio(serviceId, businessId);

    // Asignar es idempotente: cambiar la tarifa de un servicio ya asignado es lo
    // habitual y otra fila chocaría con el único (professional, service). Cobrar
    // lo del catálogo se expresa vaciando la tarifa propia, no borrando la fila.
    const existente = await this.psRepo.findOne({
      where: { professionalId, serviceId },
    });
    const ps = this.psRepo.create({
      ...(existente ?? { professionalId, serviceId }),
      customPrice: customPrice ?? null,
      customDuration: customDuration ?? null,
    });

    return this.psRepo.save(ps).catch((error: unknown) => {
      // Dos asignaciones a la vez pasan las dos por el findOne de arriba.
      if (esViolacionDeUnicidad(error)) {
        throw new ConflictException(
          "Ese servicio ya se le acababa de asignar a este profesional"
        );
      }
      throw error;
    });
  }

  /** Comprueba que el servicio pertenece al negocio antes de asignarlo. */
  private async validarServicio(
    serviceId: string,
    businessId: string
  ): Promise<void> {
    const existe = await this.serviceRepo.exists({
      where: { id: serviceId, businessId },
    });
    if (!existe) {
      throw new NotFoundException("Servicio no encontrado");
    }
  }

  async removeServiceAssignment(
    professionalId: string,
    serviceId: string,
    businessId: string
  ): Promise<void> {
    // Verifica que el profesional pertenezca al negocio del llamante.
    await this.findById(professionalId, businessId);
    await this.psRepo.delete({ professionalId, serviceId });
  }

  async getServices(
    professionalId: string,
    businessId: string
  ): Promise<ProfessionalService[]> {
    // Verifica que el profesional pertenezca al negocio del llamante.
    await this.findById(professionalId, businessId);
    return this.psRepo.find({ where: { professionalId } });
  }

  /** Da de baja un profesional, siempre que no tenga citas por atender. */
  async remove(id: string, businessId: string): Promise<void> {
    const professional = await this.findById(id, businessId);

    // Verificar historial de citas via booking-service
    const hasHistory = await this.checkProfessionalHistory(id, businessId);
    if (hasHistory.hasActiveAppointments) {
      throw new BadRequestException(
        "No se puede inactivar este profesional porque tiene citas pendientes o confirmadas. " +
          "Cancela o reasigna las citas antes de inactivarlo."
      );
    }

    await this.deactivate(professional.id, businessId);
  }

  /** Vincula un profesional con una cuenta de usuario del auth-service. */
  async linkUser(
    id: string,
    businessId: string,
    userId: string
  ): Promise<Professional> {
    const professional = await this.findById(id, businessId);

    if (professional.userId) {
      throw new ConflictException(
        "Este profesional ya tiene una cuenta de usuario vinculada"
      );
    }

    // Verificar que no haya otro profesional con el mismo userId en este negocio
    const existing = await this.repo.findOne({
      where: { userId, businessId, active: true },
    });
    if (existing) {
      throw new ConflictException(
        "Ya existe otro profesional vinculado a este usuario en el negocio"
      );
    }

    await this.repo.update({ id, businessId }, { userId });
    return this.findById(id, businessId);
  }

  async unlinkUser(id: string, businessId: string): Promise<Professional> {
    const professional = await this.findById(id, businessId);

    if (!professional.userId) {
      throw new ConflictException(
        "Este profesional no tiene una cuenta de usuario vinculada"
      );
    }

    await this.repo.update({ id, businessId }, { userId: null });
    return this.findById(id, businessId);
  }

  /** Profesional vinculado a esa cuenta de usuario dentro del negocio. */
  async findByUserId(
    userId: string,
    businessId: string
  ): Promise<Professional | null> {
    return this.repo.findOne({ where: { userId, businessId, active: true } });
  }

  /**
   * Consulta a booking el historial de citas del profesional; si booking no
   * responde, el error se propaga y la baja queda bloqueada.
   */
  private async checkProfessionalHistory(
    professionalId: string,
    businessId: string
  ): Promise<{
    hasHistory: boolean;
    hasActiveAppointments: boolean;
    totalAppointments: number;
  }> {
    const result = await this.http.pedir<{
      totalAppointments?: unknown;
      completedAppointments?: unknown;
      hasHistory?: unknown;
    }>(
      "booking",
      `/internal/appointments/professional/${professionalId}/has-history?businessId=${businessId}`
    );

    // Coercion segura: valores faltantes/no-numericos se tratan como 0
    const totalAppointments = Number(result?.totalAppointments) || 0;
    const completedAppointments = Number(result?.completedAppointments) || 0;

    return {
      hasHistory: Boolean(result?.hasHistory) || totalAppointments > 0,
      hasActiveAppointments: totalAppointments - completedAppointments > 0,
      totalAppointments,
    };
  }
}

import { Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository, EntityManager, MoreThan } from "typeorm";
import { generateSlug } from "@beautyspot/shared-utils";
import { ProfessionalProfileEntity } from "../../entities/professional-profile.entity";
import { esViolacionDeUnicidad } from "@beautyspot/nest-common";
import { UpdateProfessionalProfileDto } from "./dto/professional-profile.dto";

/** Lo que core publica de un profesional y el escaparate copia. */
export interface FichaDeProfesional {
  professionalId: string;
  businessId: string;
  name: string;
  photo?: string | null;
  specialties?: string[];
  /** Ausente: no cambia. */
  active?: boolean;
}

/**
 * Gestiona el perfil público de los profesionales en el marketplace: sincronía
 * desde el core, ajustes del negocio, visibilidad y métricas de valoración.
 */
@Injectable()
export class ProfessionalProfilesService {
  constructor(
    @InjectRepository(ProfessionalProfileEntity)
    private readonly repo: Repository<ProfessionalProfileEntity>
  ) {}

  /**
   * Crea o actualiza el perfil con lo que core publica del profesional. Es
   * idempotente: una reentrega, o el alta y la primera edición en cualquier
   * orden, dejan una sola fila con el último estado. La baja lo saca del
   * escaparate sin tocar lo que el negocio configuró, para recuperarlo si
   * vuelve.
   */
  async sincronizar(ficha: FichaDeProfesional): Promise<void> {
    const { professionalId, businessId } = ficha;
    const existente = await this.repo.findOne({
      where: { professionalId, businessId },
    });

    if (existente) {
      existente.name = ficha.name;
      if (ficha.photo !== undefined) existente.photo = ficha.photo;
      if (ficha.specialties !== undefined)
        existente.specialties = ficha.specialties;
      if (ficha.active !== undefined) existente.active = ficha.active;
      await this.repo.save(existente);
      return;
    }

    // Un profesional dado de baja sin perfil no necesita uno.
    if (ficha.active === false) return;

    try {
      await this.repo.save(
        this.repo.create({
          professionalId,
          businessId,
          name: ficha.name,
          photo: ficha.photo ?? null,
          specialties: ficha.specialties ?? [],
          slug: await this.ensureUniqueSlug(ficha.name, businessId),
        })
      );
    } catch (error: unknown) {
      // Otro evento del mismo profesional lo creó a la vez (único por negocio
      // y profesional) o se llevó el mismo slug: con la fila ya escrita, la
      // segunda pasada actualiza o elige otro.
      if (!esViolacionDeUnicidad(error)) throw error;
      await this.sincronizar(ficha);
    }
  }

  /** Actualiza los campos que el negocio controla del perfil (tagline, portafolio, redes, visibilidad). */
  async updateProfile(
    professionalId: string,
    businessId: string,
    dto: UpdateProfessionalProfileDto
  ): Promise<ProfessionalProfileEntity> {
    const profile = await this.repo.findOne({
      where: { professionalId, businessId },
    });
    if (!profile)
      throw new NotFoundException("Perfil de profesional no encontrado");

    if (dto.tagline !== undefined) profile.tagline = dto.tagline;
    if (dto.portfolio !== undefined) profile.portfolio = dto.portfolio;
    if (dto.socialInstagram !== undefined)
      profile.socialInstagram = dto.socialInstagram;
    if (dto.visibleOnProfile !== undefined)
      profile.visibleOnProfile = dto.visibleOnProfile;

    return this.repo.save(profile);
  }

  /** Muestra u oculta al profesional en el perfil público del negocio. */
  async toggleVisibility(
    professionalId: string,
    businessId: string,
    visible: boolean
  ): Promise<ProfessionalProfileEntity> {
    const profile = await this.repo.findOne({
      where: { professionalId, businessId },
    });
    if (!profile)
      throw new NotFoundException("Perfil de profesional no encontrado");

    profile.visibleOnProfile = visible;
    return this.repo.save(profile);
  }

  /** Lista los profesionales activos y visibles de un negocio, mejor valorados primero. */
  async findVisibleByBusiness(
    businessId: string
  ): Promise<ProfessionalProfileEntity[]> {
    return this.repo.find({
      where: { businessId, active: true, visibleOnProfile: true },
      order: { rating: "DESC" },
    });
  }

  /** Devuelve un perfil visible por su slug; lanza 404 si no existe. */
  async findBySlug(slug: string): Promise<ProfessionalProfileEntity> {
    const profile = await this.repo.findOne({
      where: { slug, active: true, visibleOnProfile: true },
    });
    if (!profile)
      throw new NotFoundException("Perfil de profesional no encontrado");
    return profile;
  }

  /** Lista todos los profesionales activos de un negocio (incluidos los no visibles), para uso interno. */
  async findByBusiness(
    businessId: string
  ): Promise<ProfessionalProfileEntity[]> {
    return this.repo.find({
      where: { businessId, active: true },
      order: { rating: "DESC" },
    });
  }

  /** Obtiene un perfil activo por su id; lanza 404 si no existe. */
  async findById(id: string): Promise<ProfessionalProfileEntity> {
    const profile = await this.repo.findOne({ where: { id, active: true } });
    if (!profile)
      throw new NotFoundException("Perfil de profesional no encontrado");
    return profile;
  }

  /**
   * Devuelve los profesionales visibles mejor valorados para el feed. Sin
   * reseñas no hay valoración que destacar, igual que en los negocios.
   */
  async findTopRated(limit: number): Promise<ProfessionalProfileEntity[]> {
    return this.repo.find({
      where: {
        active: true,
        visibleOnProfile: true,
        totalReviews: MoreThan(0),
      },
      order: { rating: "DESC", totalReviews: "DESC" },
      take: limit,
    });
  }

  /** Recalcula la media de calificación y el total de reseñas del profesional a partir de sus reviews. */
  async updateRating(
    professionalId: string,
    manager?: EntityManager
  ): Promise<void> {
    const repo = manager
      ? manager.getRepository(ProfessionalProfileEntity)
      : this.repo;

    const profile = await repo.findOne({ where: { professionalId } });
    if (!profile) return;

    const querySource = manager || this.repo.manager;
    const result = await querySource
      .createQueryBuilder()
      .select("AVG(r.rating)", "avg")
      .addSelect("COUNT(r.id)", "count")
      .from("reviews", "r")
      .where("r.professional_id = :pid", { pid: professionalId })
      .getRawOne();

    if (result) {
      await repo.update(
        { professionalId },
        {
          rating: Math.round(parseFloat(result.avg || 0) * 100) / 100,
          totalReviews: parseInt(result.count || 0, 10),
        }
      );
    }
  }

  /** Genera un slug a partir del nombre, añadiendo un sufijo numérico si ya está en uso. */
  private async ensureUniqueSlug(
    name: string,
    _businessId: string
  ): Promise<string> {
    const baseSlug = generateSlug(name);
    let slug = baseSlug;
    let counter = 1;

    while (await this.repo.findOne({ where: { slug } })) {
      slug = `${baseSlug}-${counter}`;
      counter++;
    }

    return slug;
  }
}

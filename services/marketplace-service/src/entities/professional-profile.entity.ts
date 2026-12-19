import { Entity, Column, Index } from "typeorm";
import { TenantEntity, numericTransformer } from "@beautyspot/database";

/** Elemento del portafolio de un profesional: imagen con título y categoría. */
export interface PortfolioItem {
  url: string;
  title?: string;
  category?: string;
}

/** Perfil público de un profesional en el marketplace, sincronizado desde core-service y ampliado por el negocio. */
@Entity("professional_profiles")
// Un perfil por profesional: los eventos de core lo crean y lo actualizan.
@Index(
  "uq_professional_profiles_profesional",
  ["businessId", "professionalId"],
  {
    unique: true,
  }
)
export class ProfessionalProfileEntity extends TenantEntity {
  @Column({ type: "uuid", name: "professional_id" })
  @Index()
  professionalId!: string;

  // Datos basicos sincronizados desde core-service
  @Column() name!: string;

  @Column({ type: "varchar", nullable: true }) photo!: string | null;

  @Column({ type: "text", nullable: true }) bio!: string;

  @Column({ type: "simple-array" }) specialties!: string[];

  @Column({ name: "years_exp", default: 0 }) yearsExp!: number;

  // Datos configurables desde el panel del negocio
  @Column({ nullable: true }) tagline!: string;

  @Column({ type: "jsonb", nullable: true }) portfolio!: PortfolioItem[] | null;

  @Column({ name: "social_instagram", nullable: true })
  socialInstagram!: string;

  // Slug para URL publica SEO-friendly
  @Column({ unique: true, nullable: true }) slug!: string;

  // Visibilidad en el perfil publico del marketplace (controlado por el dueno)
  @Column({ name: "visible_on_profile", default: true })
  visibleOnProfile!: boolean;

  // Las derivan las reseñas; no se escriben a mano.
  @Column({
    type: "decimal",
    precision: 3,
    scale: 2,
    transformer: numericTransformer,
    default: 0,
  })
  rating!: number;

  @Column({ name: "total_reviews", default: 0 }) totalReviews!: number;

  @Column({ default: true }) active!: boolean;
}

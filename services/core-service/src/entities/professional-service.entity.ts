import { Entity, Column, ManyToOne, JoinColumn, Unique, Index } from "typeorm";
import { BaseEntity, numericTransformer } from "@beautyspot/database";
import { Professional } from "./professional.entity";
import { Service } from "./service.entity";

/** Relación profesional–servicio: qué servicios presta cada profesional, con precio/duración propios opcionales. */
@Entity("professional_services")
// La única empieza por el profesional: buscar por servicio necesita el suyo.
@Index("idx_professional_services_servicio", ["serviceId"])
@Unique(["professionalId", "serviceId"])
export class ProfessionalService extends BaseEntity {
  @Column({ type: "uuid", name: "professional_id" }) professionalId!: string;
  @Column({ type: "uuid", name: "service_id" }) serviceId!: string;
  @Column({
    type: "decimal",
    precision: 10,
    scale: 2,
    transformer: numericTransformer,
    nullable: true,
    name: "custom_price",
  })
  customPrice!: number | null;
  @Column({ type: "int", nullable: true, name: "custom_duration" })
  customDuration!: number | null;

  @ManyToOne(() => Professional, { onDelete: "CASCADE" })
  @JoinColumn({ name: "professional_id" })
  professional!: Professional;

  @ManyToOne(() => Service)
  @JoinColumn({ name: "service_id" })
  service!: Service;
}

import {
  Check,
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from "typeorm";
import { User } from "./user.entity";

/**
 * Fallos de contraseña de una cuenta desde una IP, y el bloqueo que provocan.
 * El bloqueo es de esa pareja: quien prueba contraseñas contra la cuenta de
 * otro solo se bloquea a sí mismo, y el titular sigue entrando desde la suya.
 */
@Entity("bloqueos_de_acceso")
@Check("CHK_bloqueos_de_acceso_contadores", `"fallos" >= 0 AND "bloqueos" >= 0`)
export class BloqueoDeAcceso {
  @PrimaryColumn({ type: "uuid", name: "user_id" })
  userId!: string;

  @PrimaryColumn({ type: "varchar", length: 64 })
  ip!: string;

  /** Fallos seguidos desde el último bloqueo o acceso correcto. */
  @Column({ type: "int", default: 0 })
  fallos!: number;

  /** Bloqueos encadenados; cada uno dobla la espera del siguiente. */
  @Column({ type: "int", default: 0 })
  bloqueos!: number;

  @Column({ type: "timestamptz", nullable: true, name: "bloqueado_hasta" })
  bloqueadoHasta!: Date | null;

  @UpdateDateColumn({ type: "timestamptz", name: "updated_at" })
  updatedAt!: Date;

  @ManyToOne(() => User, { onDelete: "CASCADE" })
  @JoinColumn({ name: "user_id" })
  user!: User;
}

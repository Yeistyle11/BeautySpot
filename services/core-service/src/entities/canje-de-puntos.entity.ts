import { Entity, Column, Check, Index } from "typeorm";
import { TenantEntity, enCatalogo } from "@beautyspot/database";

/** En qué punto está un canje de puntos. */
export enum EstadoDelCanje {
  /** Descontados del saldo; el cobro que los gasta aún no consta. */
  RESERVADO = "RESERVADO",
  /** El cobro se registró: los puntos están gastados. */
  CONFIRMADO = "CONFIRMADO",
  /** El cobro no se registró y los puntos volvieron al saldo. */
  DEVUELTO = "DEVUELTO",
}

/**
 * Puntos que un cobro descuenta del saldo de un cliente, identificados por el
 * intento de cobro (`solicitudId`). Con él, reservar dos veces el mismo intento
 * descuenta una sola, y devolver solo actúa sobre lo que sigue reservado.
 */
@Entity("canjes_de_puntos")
@Check(
  "CHK_canjes_de_puntos_estado",
  enCatalogo("estado", Object.values(EstadoDelCanje))
)
@Index("uq_canjes_de_puntos_solicitud", ["businessId", "solicitudId"], {
  unique: true,
})
// El barrido de huérfanos recorre solo lo que sigue reservado, por antigüedad.
@Index("idx_canjes_de_puntos_reservados", ["createdAt"], {
  where: `"estado" = 'RESERVADO'`,
})
export class CanjeDePuntos extends TenantEntity {
  @Column({ type: "uuid", name: "client_id" })
  clientId!: string;

  @Column({ type: "uuid", name: "solicitud_id" })
  solicitudId!: string;

  @Column({ type: "int" })
  puntos!: number;

  @Column({ type: "varchar", length: 20, default: EstadoDelCanje.RESERVADO })
  estado!: EstadoDelCanje;
}

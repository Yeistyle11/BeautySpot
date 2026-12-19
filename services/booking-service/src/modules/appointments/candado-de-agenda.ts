import { EntityManager } from "typeorm";

/**
 * Toma, hasta el fin de la transacción, la agenda de cada profesional: quien
 * reserva, reagenda o bloquea a uno de ellos espera su turno, y quien opera
 * sobre otro profesional no se entera. Las toma en orden, para que dos
 * operaciones con varios profesionales no se esperen la una a la otra.
 */
export async function tomarAgendas(
  manager: EntityManager,
  businessId: string,
  profesionales: string[]
): Promise<void> {
  const enOrden = [...new Set(profesionales)].sort();
  for (const professionalId of enOrden) {
    await manager.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [`agenda:${businessId}:${professionalId}`]
    );
  }
}

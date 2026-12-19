/**
 * Redondea a céntimos, la escala con la que se guarda el dinero. Se aplica a
 * toda suma o resta de importes que se guarda o se compara.
 */
export function redondearAPesos(importe: number): number {
  return Math.round((importe + Number.EPSILON) * 100) / 100;
}

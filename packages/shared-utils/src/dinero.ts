/**
 * Redondea a céntimos, que es la escala con la que se guarda el dinero. Toda
 * suma o resta de importes pasa por aquí antes de guardarse o compararse: en
 * coma flotante, 0.1 + 0.2 no es 0.3, y una caja que cuadra descuadraría por
 * 5e-17.
 */
export function redondearAPesos(importe: number): number {
  return Math.round((importe + Number.EPSILON) * 100) / 100;
}

/**
 * Nombre canónico de un servicio: sin el sufijo `-service`, para que
 * `booking` y `booking-service` resuelvan a la misma URL y compartan breaker.
 */
export function nombreDeServicio(nombre: string): string {
  return nombre.replace(/-service$/, "");
}

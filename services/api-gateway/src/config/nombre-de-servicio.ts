/**
 * Nombre canónico de un servicio, sin el sufijo `-service`: `booking` y
 * `booking-service` dan el mismo.
 */
export function nombreDeServicio(nombre: string): string {
  return nombre.replace(/-service$/, "");
}

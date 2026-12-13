import type { DataSource } from "typeorm";

/** Filas que se borran como mucho en cada sentencia. */
export const TAMANO_DEL_LOTE_DE_BORRADO = 5000;

/**
 * Ejecuta un DELETE por lotes hasta que no quede nada que borrar, para que
 * una purga grande no bloquee la tabla ni infle el WAL de una sola vez.
 *
 * `sql` recibe sus parámetros y, como último, el tamaño del lote: debe acotar
 * con él la subconsulta que elige las filas (`... LIMIT $n`). Devuelve el
 * total de filas borradas.
 */
export async function borrarEnLotes(
  dataSource: DataSource,
  sql: string,
  parametros: unknown[] = [],
  tamano: number = TAMANO_DEL_LOTE_DE_BORRADO
): Promise<number> {
  let total = 0;
  for (;;) {
    // En Postgres, query() de un DELETE devuelve [filas, número de afectadas].
    const resultado: unknown = await dataSource.query(sql, [
      ...parametros,
      tamano,
    ]);
    const afectadas = Array.isArray(resultado) ? Number(resultado[1] ?? 0) : 0;
    total += afectadas;
    if (afectadas < tamano) return total;
  }
}

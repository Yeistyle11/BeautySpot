import { existsSync, readdirSync } from "fs";
import * as path from "path";

/** Lo mínimo del DataSource de TypeORM que hace falta para leer lo aplicado. */
export interface ConsultaSql {
  query(sql: string): Promise<unknown>;
}

/**
 * Nombres de las migraciones compiladas en `dir`, tal como TypeORM los guarda
 * en la tabla `migrations`: la propiedad `name` de la clase, o su nombre.
 */
export function leerMigracionesCompiladas(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const nombres: string[] = [];
  for (const archivo of readdirSync(dir).filter((a) => a.endsWith(".js"))) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const modulo = require(path.resolve(dir, archivo)) as Record<
      string,
      unknown
    >;
    for (const exportado of Object.values(modulo)) {
      // Solo las clases de migración: un archivo puede exportar también ayudas.
      if (
        typeof exportado !== "function" ||
        typeof (exportado.prototype as { up?: unknown } | undefined)?.up !==
          "function"
      ) {
        continue;
      }
      const instancia = new (exportado as new () => { name?: string })();
      nombres.push(instancia.name ?? exportado.name);
    }
  }
  return nombres;
}

/** Las migraciones que existen en el código y la base aún no tiene. */
export async function migracionesPendientes(
  baseDeDatos: ConsultaSql,
  esperadas: string[]
): Promise<string[]> {
  if (esperadas.length === 0) return [];
  let aplicadas: string[] = [];
  try {
    const filas = (await baseDeDatos.query("SELECT name FROM migrations")) as {
      name: string;
    }[];
    aplicadas = filas.map((f) => f.name);
  } catch (error) {
    // Sin tabla `migrations` no se aplicó ninguna; cualquier otro fallo sube.
    if ((error as { code?: string }).code !== "42P01") throw error;
  }
  return esperadas.filter((nombre) => !aplicadas.includes(nombre));
}

/**
 * En producción, rechaza arrancar con migraciones sin aplicar: el `/health`
 * hace `SELECT 1` y seguiría en verde aunque falten columnas, y el fallo
 * aparecería como 500 en la primera petición que las toque. Fuera de
 * producción el esquema lo pone `synchronize`.
 */
export async function exigirMigracionesAlDia(
  baseDeDatos: ConsultaSql,
  dir: string,
  entorno: string | undefined = process.env.NODE_ENV
): Promise<void> {
  if (entorno !== "production") return;
  const pendientes = await migracionesPendientes(
    baseDeDatos,
    leerMigracionesCompiladas(dir)
  );
  if (pendientes.length > 0) {
    throw new Error(
      `Hay ${pendientes.length} migración(es) sin aplicar: ${pendientes.join(", ")}. ` +
        "Aplícalas con `npm run migration:run:dist` antes de arrancar (DEPLOY.md)."
    );
  }
}

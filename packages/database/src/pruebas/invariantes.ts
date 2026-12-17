import { randomUUID } from "crypto";
import { DataSource } from "typeorm";

/** Columna tal como la describe `information_schema`. */
interface Columna {
  column_name: string;
  data_type: string;
  udt_name: string;
}

/**
 * Valor de relleno para una columna obligatoria sin valor por defecto, según su
 * tipo. Sirve para probar una invariante sin escribir cada columna de la fila:
 * quien llama da las que importan y el resto se rellena.
 */
export function valorDeRelleno(columna: Columna): unknown {
  switch (columna.data_type) {
    case "uuid":
      return randomUUID();
    case "integer":
    case "smallint":
    case "bigint":
    case "numeric":
    case "double precision":
    case "real":
      // 1 y no 0: cumple a la vez los CHECK de no negativo y los de rango que
      // empiezan en 1 (una valoración de 1 a 5).
      return 1;
    case "boolean":
      return false;
    case "date":
      return "2026-01-15";
    case "time without time zone":
      return "10:00";
    case "timestamp without time zone":
    case "timestamp with time zone":
      return new Date();
    case "jsonb":
    case "json":
      return "{}";
    case "ARRAY":
      return "{}";
    case "USER-DEFINED":
      // Un enum de Postgres: su primer valor, que se lee aparte.
      return null;
    default:
      // Único: una columna de texto con índice único (un slug) no choca.
      return `relleno-${columna.column_name}-${randomUUID().slice(0, 8)}`;
  }
}

/**
 * Inserta una fila con los valores dados y rellena las demás columnas
 * obligatorias que no tienen valor por defecto. Devuelve el error de Postgres
 * si la base la rechaza, o `null` si entró.
 */
export async function insertarFila(
  dataSource: DataSource,
  tabla: string,
  valores: Record<string, unknown>
): Promise<{ code: string; constraint?: string } | null> {
  const obligatorias: Columna[] = await dataSource.query(
    `SELECT column_name, data_type, udt_name
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1
        AND is_nullable = 'NO' AND column_default IS NULL`,
    [tabla]
  );

  const fila: Record<string, unknown> = {};
  for (const columna of obligatorias) {
    if (columna.column_name in valores) continue;
    fila[columna.column_name] =
      columna.data_type === "USER-DEFINED"
        ? await primerValorDelEnum(dataSource, columna.udt_name)
        : valorDeRelleno(columna);
  }
  Object.assign(fila, valores);

  const nombres = Object.keys(fila);
  try {
    await dataSource.query(
      `INSERT INTO "${tabla}" (${nombres.map((n) => `"${n}"`).join(", ")})
       VALUES (${nombres.map((_, i) => `$${i + 1}`).join(", ")})`,
      nombres.map((n) => fila[n])
    );
    return null;
  } catch (error: unknown) {
    const conCodigo = error as {
      code?: string;
      constraint?: string;
      driverError?: { code?: string; constraint?: string };
    };
    const code = conCodigo.code ?? conCodigo.driverError?.code;
    if (!code) throw error;
    return {
      code,
      constraint: conCodigo.constraint ?? conCodigo.driverError?.constraint,
    };
  }
}

async function primerValorDelEnum(
  dataSource: DataSource,
  tipo: string
): Promise<string> {
  const [fila]: { valor: string }[] = await dataSource.query(
    `SELECT e.enumlabel AS valor
       FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
      WHERE t.typname = $1
      ORDER BY e.enumsortorder
      LIMIT 1`,
    [tipo]
  );
  return fila.valor;
}

/** Violación de unicidad (un índice único, también parcial). */
export const VIOLA_UNICIDAD = "23505";
/** Violación de un CHECK (un catálogo, un rango). */
export const VIOLA_CHECK = "23514";

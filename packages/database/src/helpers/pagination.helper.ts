import {
  FindManyOptions,
  Repository,
  SelectQueryBuilder,
  ObjectLiteral,
} from "typeorm";
import { IPaginatedResponse } from "@beautyspot/shared-types";

/** Parámetros de paginación ya validados que consume {@link paginate}. */
export interface PaginateParams {
  page: number;
  limit: number;
  offset: number;
  sort: string;
  order: "ASC" | "DESC";
}

/**
 * Ejecuta una consulta paginada sobre un repositorio y devuelve los datos junto
 * con la metadata estándar de paginación ({@link IPaginatedResponse}).
 */
export async function paginate<T extends ObjectLiteral>(
  repository: Repository<T>,
  params: PaginateParams,
  findOptions?: FindManyOptions<T>
): Promise<IPaginatedResponse<T>> {
  // Un `order` explícito en findOptions tiene prioridad (permite ordenar por
  // varios campos, ej. date DESC + startTime ASC); si no se pasa, se usa el
  // sort validado que llega en los parámetros de paginación.
  const { order: explicitOrder, ...restOptions } = findOptions ?? {};
  const orden = (explicitOrder ?? { [params.sort]: params.order }) as Record<
    string,
    unknown
  >;
  const [data, total] = await repository.findAndCount({
    ...restOptions,
    skip: params.offset,
    take: params.limit,
    order: conDesempate(
      orden,
      clavesPrimarias(repository.metadata)
    ) as FindManyOptions<T>["order"],
  });

  return { data, meta: metadataDePaginacion(params, total) };
}

/**
 * Pagina una consulta ya construida con el query builder y devuelve el mismo
 * sobre que {@link paginate}, que solo acepta repositorios. El orden lo pone
 * quien construye la consulta, que sabe si ordena por columna o por expresion.
 */
export async function paginarQueryBuilder<T extends ObjectLiteral>(
  qb: SelectQueryBuilder<T>,
  params: PaginateParams
): Promise<IPaginatedResponse<T>> {
  const alias = qb.expressionMap?.mainAlias;
  const ordenadas = Object.keys(qb.expressionMap?.orderBys ?? {});
  for (const clave of clavesPrimarias(
    alias?.hasMetadata ? alias.metadata : undefined
  )) {
    const columna = `${alias?.name}.${clave}`;
    if (!ordenadas.includes(columna)) qb.addOrderBy(columna, "ASC");
  }

  const [data, total] = await qb
    .skip(params.offset)
    .take(params.limit)
    .getManyAndCount();

  return { data, meta: metadataDePaginacion(params, total) };
}

/**
 * Añade la clave primaria como último criterio. Ordenar solo por fecha, nombre
 * o valoración deja empates, y entre empates Postgres no garantiza el mismo
 * orden de una página a otra: una fila saldría en dos y otra en ninguna.
 */
export function conDesempate(
  orden: Record<string, unknown>,
  claves: string[]
): Record<string, unknown> {
  const resultado = { ...orden };
  for (const clave of claves) {
    if (!(clave in resultado)) resultado[clave] = "ASC";
  }
  return resultado;
}

/** Propiedades de la clave primaria de la entidad, si se conoce. */
function clavesPrimarias(
  metadata: { primaryColumns?: { propertyName: string }[] } | undefined
): string[] {
  return metadata?.primaryColumns?.map((c) => c.propertyName) ?? [];
}

/** Metadatos de la página a partir de lo pedido y de cuántos hay en total. */
export function metadataDePaginacion(
  params: Pick<PaginateParams, "page" | "limit">,
  total: number
): IPaginatedResponse<never>["meta"] {
  const totalPages = Math.ceil(total / params.limit);

  return {
    page: params.page,
    limit: params.limit,
    total,
    totalPages,
    hasNext: params.page < totalPages,
    hasPrev: params.page > 1,
  };
}

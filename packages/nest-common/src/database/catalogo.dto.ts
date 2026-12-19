import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsUUID,
  Min,
  ValidateNested,
} from "class-validator";
import type { PaginateParams } from "@beautyspot/database";
import { parsePaginationQuery } from "@beautyspot/shared-utils";

/** Elementos que se pueden reordenar de una vez. */
export const MAXIMO_A_REORDENAR = 500;

/** Posición nueva de un elemento del catálogo. */
export class PosicionEnCatalogoDto {
  @IsUUID()
  id!: string;

  @IsInt()
  @Min(0)
  sortOrder!: number;
}

/**
 * Cuerpo de `POST /reorder` de un catálogo. Un id repetido se rechaza: la
 * sentencia lo contaría una vez y la reordenación se daría por incompleta.
 */
export class ReordenarCatalogoDto {
  @IsArray()
  @ArrayMaxSize(MAXIMO_A_REORDENAR)
  @ArrayUnique((posicion: PosicionEnCatalogoDto) => posicion.id, {
    message: "Cada elemento puede aparecer una sola vez",
  })
  @ValidateNested({ each: true })
  @Type(() => PosicionEnCatalogoDto)
  items!: PosicionEnCatalogoDto[];
}

/**
 * Paginación de un listado de catálogo: página y límite acotados como en el
 * resto de listados, y siempre en el orden que eligió el negocio.
 */
export function paginacionDeCatalogo(
  page?: string,
  limit?: string
): PaginateParams {
  const {
    page: pagina,
    limit: limite,
    offset,
  } = parsePaginationQuery({
    page,
    limit,
  });
  return {
    page: pagina,
    limit: limite,
    offset,
    sort: "sortOrder",
    order: "ASC",
  };
}

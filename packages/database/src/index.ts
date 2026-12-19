// Punto único de reexportación de las utilidades de base de datos compartidas.
export { BaseEntity } from "./entities/base.entity";
export { TenantEntity } from "./entities/tenant.entity";
export { AuditableEntity } from "./entities/audit.entity";
export {
  createTypeOrmModuleOptions,
  createMigrationDataSourceOptions,
} from "./config/typeorm.config";
export {
  paginate,
  paginarQueryBuilder,
  metadataDePaginacion,
} from "./helpers/pagination.helper";
export { contieneTexto } from "./helpers/busqueda.helper";
export { distanciaEnKm } from "./helpers/geo.helper";
export { enCatalogo } from "./helpers/catalogo.helper";
export {
  borrarEnLotes,
  TAMANO_DEL_LOTE_DE_BORRADO,
} from "./helpers/borrado.helper";
export type { PaginateParams } from "./helpers/pagination.helper";
export { numericTransformer } from "./transformers/numeric.transformer";
export {
  insertarFila,
  valorDeRelleno,
  VIOLA_UNICIDAD,
  VIOLA_CHECK,
} from "./pruebas/invariantes";

# Índice de documentación

Mapa de la documentación de BeautySpot. Hay dos tipos de documento, y conviene
saber cuál se está leyendo:

| Tipo                  | Qué significa                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 🟢 **Realidad**       | Describe lo que el código hace hoy, verificado contra el repositorio. Si contradice al código, el error es del documento. |
| 🔵 **Especificación** | Describe lo que el producto debe ser: requisitos, diseño, modelo de negocio. Puede incluir cosas no construidas.          |

Los documentos 🔵 llevan un aviso en la cabecera. Para saber qué parte del plan
está construida, [06-ROADMAP.md](06-ROADMAP.md#dónde-está-el-proyecto).

## Empezar aquí

| Documento                    | Tipo | Para qué                                            |
| ---------------------------- | ---- | --------------------------------------------------- |
| [../README.md](../README.md) | 🟢   | Visión general, stack y puesta en marcha rápida     |
| [SETUP.md](SETUP.md)         | 🟢   | Montar el entorno de desarrollo paso a paso         |
| [DOCKER.md](DOCKER.md)       | 🟢   | Qué hace cada compose y cómo construir las imágenes |

## Referencia técnica

| Documento                                          | Tipo | Contenido                                                                                 |
| -------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------- |
| [API.md](API.md)                                   | 🟢   | Todas las rutas, con roles, paginación, errores y enrutado del gateway                    |
| [04-ARQUITECTURA.md](04-ARQUITECTURA.md)           | 🟢   | Arquitectura, ADRs, comunicación entre servicios, multi-tenancy, eventos, circuit breaker |
| [05-BASE-DATOS.md](05-BASE-DATOS.md)               | 🟢   | Las tablas de las 7 bases, con columnas, índices y su motivo                              |
| [13-SCHEMA-BASEDATOS.md](13-SCHEMA-BASEDATOS.md)   | 🟢   | Escribir SQL a mano: volcar el DDL real, tipos enum, qué hay en una base recién creada    |
| [08-ROLES-PERMISOS.md](08-ROLES-PERMISOS.md)       | 🟢   | Los 6 roles y la matriz de permisos                                                       |
| [TESTING.md](TESTING.md)                           | 🟢   | Tests unitarios y de integración, cobertura, cómo escribir uno                            |
| [CI-CD.md](CI-CD.md)                               | 🟢   | El workflow de GitHub Actions: qué hace cada job y cuándo se publica una versión          |
| [../DEPLOY.md](../DEPLOY.md)                       | 🟢   | Despliegue en producción: imágenes, migraciones, compose de producción y checklist        |
| [16-AUDITORIA-TECNICA.md](16-AUDITORIA-TECNICA.md) | 📅   | Medición de seguridad, arquitectura, rendimiento y calidad en la fecha que indica         |
| [10-DEVOPS.md](10-DEVOPS.md)                       | 🔵   | Estrategia DevOps objetivo (entornos, observabilidad, escalado)                           |

📅 es una foto fechada: sus cifras valen para el día en que se midieron.

## Producto y negocio

| Documento                                                    | Tipo | Contenido                                                  |
| ------------------------------------------------------------ | ---- | ---------------------------------------------------------- |
| [01-REQUISITOS.md](01-REQUISITOS.md)                         | 🔵   | Requisitos funcionales y no funcionales                    |
| [02-MODULOS.md](02-MODULOS.md)                               | 🔵   | Desglose funcional por módulo                              |
| [06-ROADMAP.md](06-ROADMAP.md)                               | 🔵   | Plan por fases. Su apartado «Dónde está el proyecto» es 🟢 |
| [07-UX.md](07-UX.md)                                         | 🔵   | Diseño de experiencia y sistema visual                     |
| [09-DIFERENCIADORES.md](09-DIFERENCIADORES.md)               | 🔵   | Diferenciadores frente a la competencia                    |
| [11-MVP.md](11-MVP.md)                                       | 🔵   | Alcance del producto mínimo                                |
| [12-MODELO-NEGOCIO.md](12-MODELO-NEGOCIO.md)                 | 🔵   | Modelo de negocio, planes y precios                        |
| [14-MARKETPLACE-EXPERIENCE.md](14-MARKETPLACE-EXPERIENCE.md) | 🔵   | Experiencia del marketplace público                        |

`Configuracion_Entorno_Virtual.docx` y `generate_docx.py` no forman parte de la
documentación mantenida.

## Preguntas frecuentes

**¿Qué endpoints existen y quién puede llamarlos?**
[API.md](API.md). Se mantiene a mano junto con los controladores: si una ruta no
está ahí, no existe.

**¿Cómo llamo a la API?**
`http://localhost:3000/api/v1/{servicio}/{ruta}`, con el nombre corto del
servicio (`core`, `booking`…). El gateway quita ese prefijo y reenvía el resto
al servicio. Ver [API.md](API.md#url-y-enrutado-del-gateway).

**¿Cómo levanto esto en local?**
[SETUP.md](SETUP.md).

**¿Cómo se despliega?**
Con `docker-compose.prod.yml`, las imágenes publicadas en GHCR y las
migraciones aplicadas a mano. Procedimiento y checklist en
[../DEPLOY.md](../DEPLOY.md).

**¿Cómo ejecuto los tests? ¿Y los de integración?**
[TESTING.md](TESTING.md).

**¿Por qué falla el CI?**
[CI-CD.md](CI-CD.md) explica qué comprueba cada job.

**¿Dónde están las decisiones de arquitectura?**
En los ADRs de [04-ARQUITECTURA.md](04-ARQUITECTURA.md).

**¿Qué columnas tiene una tabla?**
[05-BASE-DATOS.md](05-BASE-DATOS.md). La fuente es la entidad (glob
`services/*/src/**/*.entity.ts`) y su migración; que coincidan lo comprueba
`src/test/schema-migrations.int-test.ts` en cada servicio con base de datos.

**¿Qué eventos publica cada servicio y quién los consume?**
El catálogo está en
[04-ARQUITECTURA.md](04-ARQUITECTURA.md#71-catalogo-de-eventos); los nombres y
payloads, en `packages/event-types`.

**¿Dónde está la interfaz?**
En `apps/frontend/` (Next.js). Cualquier referencia a `src/app/admin/`,
`prisma/` o un `next.config.js` en la raíz del repositorio es errónea.

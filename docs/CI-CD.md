# Integración continua

Un único workflow: `.github/workflows/tests.yml`, con nombre **CI**.

## Cuándo se ejecuta

| Evento              | Detalle                                                 |
| ------------------- | ------------------------------------------------------- |
| `push`              | A `main`, y los tags de versión `v*.*.*`                |
| `pull_request`      | `opened`, `synchronize`, `reopened`, `ready_for_review` |
| `workflow_dispatch` | Manual                                                  |

Un push nuevo a un PR cancela su run anterior (`concurrency` con
`cancel-in-progress` solo en `pull_request`); en `main` cada commit conserva su
run.

El workflow declara `permissions: contents: read`. Las actions van fijadas por
SHA con la versión en un comentario, y `.github/dependabot.yml` abre PR
semanales con las actualizaciones menores y de parche de npm (agrupadas) y de las
actions; los saltos mayores se hacen a mano. Node no entra en Dependabot porque
va fijado a la vez en `.nvmrc` y en las imágenes.

## Los jobs

| Job            | Depende de                                                  | Qué hace                                                                       |
| -------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `quality`      | —                                                           | Auditoría de dependencias, formato, build, lint, tipos y compose de producción |
| `test`         | —                                                           | Tests unitarios con cobertura y umbral                                         |
| `integration`  | —                                                           | Los `*.int-test.ts` de los 8 servicios contra infra real                       |
| `changes`      | —                                                           | Calcula qué imágenes Docker hay que construir                                  |
| `docker-build` | `quality`, `changes`                                        | Construye las imágenes de la matriz, sin subirlas                              |
| `publicar`     | `quality`, `test`, `integration`, `changes`, `docker-build` | Solo en un tag: sube las imágenes a GHCR                                       |
| `ci`           | `quality`, `test`, `integration`, `changes`, `docker-build` | **Check agregado**                                                             |

### `quality`

Node de `.nvmrc` y `npm ci --legacy-peer-deps`, que instala exactamente el
lockfile y falla si no casa con los `package.json`. Después, en orden:

1. `npm audit --omit=dev --audit-level=critical`: corta con vulnerabilidades
   críticas en dependencias de producción.
2. `npm run format:check`, `npm run build`, `npm run lint`, `npm run type-check`.
3. `docker compose -f docker-compose.prod.yml config --quiet` con las plantillas
   `.env.prod.example` y `env/*.env.example` copiadas: comprueba que el compose de
   producción parsea y que toda variable que interpola está declarada.

### `test`

Compila los paquetes compartidos, crea las bases con `init-test.sql` sobre
Postgres, Redis y RabbitMQ como _service containers_ (5434/6380/5673) y ejecuta
`npm run test:coverage`, que falla si la cobertura baja del umbral (ver
[TESTING.md](TESTING.md#cobertura)). Sube el informe a Codecov con
`fail_ci_if_error: false`, así que un fallo de Codecov no rompe el CI. Corre con
`TZ: America/Bogota`.

### `integration`

Levanta la infraestructura con el propio `docker-compose.test.yml` (`up -d
--wait`, que espera a los tres healthchecks) en lugar de bloques `services:`,
para no duplicar puertos y credenciales que ya están en los `.env.test`; además,
un _service container_ no admite cambiar el `command`, que es como Redis recibe
`--requirepass`. Compila los paquetes compartidos y recorre los 8 servicios con
`set -euo pipefail`, así que para en el primero que falle. Si algo va mal vuelca
las últimas 50 líneas de log de la infraestructura, y siempre termina con
`down -v`.

Este job también es el que ejecuta las migraciones: `schema-migrations.int-test.ts`
crea cada esquema desde cero con las migraciones y exige que coincida con las
entidades.

### `changes` y `docker-build`

`changes` calcula con `git diff` contra la base del PR (o el commit anterior en
un push) qué imágenes afecta el cambio, y se las pasa a `docker-build` como
matriz JSON. Cada imagen se reconstruye si cambia su directorio. **Fuerzan las 9**
—porque los builds parten de la raíz del monorepo— `package.json`,
`package-lock.json`, `turbo.json`, `tsconfig.base.json`, `.dockerignore`, todo
`packages/` y `.github/workflows/`. Sin base de comparación fiable
(`workflow_dispatch`, rama nueva, tag) se construyen todas. Si no hay ninguna que
construir, `docker-build` se omite (`if: needs.changes.outputs.images != '[]'`).

| Cambio                               | Imágenes        |
| ------------------------------------ | --------------- |
| Solo documentación                   | 0 → job omitido |
| Solo `apps/frontend`                 | 1               |
| Lockfile, `packages/*` o el workflow | 9               |

La matriz usa `fail-fast: false`: cada imagen se construye hasta el final aunque
otra falle, así un run da el diagnóstico completo en vez de destapar los fallos
de uno en uno. La caché de buildx es `type=gha` por imagen.

### `publicar`

Solo con un tag `v*.*.*`, y después de que todo lo anterior haya pasado sobre ese
commit: lo que se despliega es lo que validó la CI. Reconstruye las nueve imágenes
desde la caché que dejó `docker-build` y las sube a
`ghcr.io/<dueño en minúsculas>/beautyspot-<imagen>:<versión sin la v>`.

Es el único job con `packages: write`. El frontend recibe `NEXT_PUBLIC_SITE_URL`
y `NEXT_PUBLIC_IMAGE_HOSTS` de las variables del repositorio (Settings →
Variables → Actions); sin la primera usa `https://appbeautyspot.com`.

No forma parte de `ci`: en un PR o en `main` se omite, y en un tag un fallo al
publicar se ve en su propio job.

### `ci`, el check agregado

Con `if: always()`, lee `toJSON(needs)` y falla si algún job quedó en `failure` o
`cancelled`. Un job **omitido cuenta como correcto**, porque `docker-build` se
omite legítimamente cuando no hay imágenes que construir.

Es el único job que tiene sentido marcar como _required check_: los nombres de
`docker-build` salen de una matriz dinámica y el job entero desaparece en algunos
runs, así que exigirlos por nombre dejaría el check ausente y bloquearía el merge.

## Protección de `main`

`main` tiene bloqueados el force-push y el borrado, y **no exige checks ni
reviews** (`enforce_admins` desactivado): con un check requerido, el dueño del
repositorio tendría que usar el _bypass_ en cada merge propio. El job `ci` es,
por tanto, informativo. Para exigirlo:

```bash
curl -X PUT -H "Authorization: Bearer $TOKEN" \
  -d '{"required_status_checks":{"strict":false,"contexts":["ci"]},
       "enforce_admins":false,"required_pull_request_reviews":null,"restrictions":null}' \
  https://api.github.com/repos/Yeistyle11/BeautySpot/branches/main/protection
```

## Coste

El repositorio es público, así que los minutos en runners estándar
(`ubuntu-latest`, el que usan todos los jobs) no se facturan. Si pasa a privado,
lo caro es `docker-build`, que es por lo que existe `changes`. Los _larger
runners_ se facturan incluso en repositorios públicos.

## Lo que el CI no hace

- **No despliega.** Publica las imágenes de una versión, pero descargarlas y
  arrancarlas en el servidor es manual ([DEPLOY.md](../DEPLOY.md)).
- **No aplica migraciones** a ningún entorno; solo las ejecuta contra la base de
  test.
- **No escanea las imágenes** Docker; la única comprobación de seguridad es el
  `npm audit` de `quality`.
- **No hay tests end-to-end.**

## Ver también

- [TESTING.md](TESTING.md) — qué se ejecuta en cada job
- [../DEPLOY.md](../DEPLOY.md) — despliegue

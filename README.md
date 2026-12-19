# BeautySpot

Plataforma SaaS multi-tenant para gestionar barberías, salones de belleza, spas y
centros estéticos. Monorepo con microservicios NestJS, frontend Next.js,
PostgreSQL, Redis y RabbitMQ.

## Arquitectura

| Capa           | Tecnología                                              |
| -------------- | ------------------------------------------------------- |
| Backend        | NestJS 11 + TypeORM + TypeScript (8 servicios)          |
| Frontend       | Next.js 16 (App Router) + React 19 + Tailwind + Zustand |
| Base de datos  | PostgreSQL 16.16: una base por servicio (7 en total)    |
| Caché/sesiones | Redis 7.4.12                                            |
| Bus de eventos | RabbitMQ 4.4.2                                          |
| Monorepo       | Turborepo + npm workspaces                              |
| Runtime        | Node 26.12.1 (`.nvmrc`), imágenes `node:26.12.1-alpine` |

| Servicio             | Puerto | Base de datos             | Responsabilidad                                                     |
| -------------------- | ------ | ------------------------- | ------------------------------------------------------------------- |
| api-gateway          | 3000   | —                         | Enrutado, validación de JWT, tenant, rate limiting, circuit breaker |
| auth-service         | 3001   | `beautyspot_auth`         | Registro, login, JWT, personal, membresías                          |
| core-service         | 3002   | `beautyspot_core`         | Negocios, sedes, profesionales, servicios, clientes, imágenes       |
| booking-service      | 3003   | `beautyspot_booking`      | Citas, disponibilidad, bloqueos, reserva pública, recordatorios     |
| payment-service      | 3004   | `beautyspot_payment`      | Pagos manuales, facturas, caja                                      |
| notification-service | 3005   | `beautyspot_notification` | Notificaciones in-app, preferencias, correo                         |
| marketplace-service  | 3006   | `beautyspot_marketplace`  | Perfiles públicos, búsqueda, feed, reseñas                          |
| analytics-service    | 3007   | `beautyspot_analytics`    | KPIs, métricas, reportes                                            |

El frontend llama siempre a `/api/v1/<servicio>/<ruta>`, que el gateway reenvía
al servicio. Todas las rutas, con sus roles, están en [docs/API.md](docs/API.md).

Decisiones principales:

- **Multi-tenancy lógica**: columna `businessId` en las tablas de negocio. El
  gateway toma el tenant del JWT y lo reenvía en `x-business-id`. Quien trabaja
  en varios negocios elige uno de los suyos con esa misma cabecera; uno ajeno
  da 403 (salvo a `SUPER_ADMIN`).
- **Una base por servicio**: ningún servicio lee las tablas de otro; se
  comunican por HTTP interno y por eventos.
- **Transactional Outbox** en auth, core, booking, marketplace y payment: el
  evento se guarda en la misma transacción que el cambio y un worker lo publica
  después.
- **Circuit breaker** por servicio en el gateway: abre ante 5xx, timeout o
  error de red.
- **Invalidación de sesión entre servicios**: cada servicio comprueba el
  `tokenVersion` del token (auth-service es la fuente, Redis la caché), así que
  un logout invalida los tokens ya emitidos.
- **Las invariantes viven en la base**: una caja abierta por sede, un cobro vivo
  por cita, una reseña por cita y un número de factura por negocio son índices
  únicos, no solo comprobaciones en código.

Detalle y ADRs en [docs/04-ARQUITECTURA.md](docs/04-ARQUITECTURA.md).

## Puesta en marcha

Requisitos: Node 26.12.1, npm 11 y Docker con Compose v2. Docker solo levanta la
infraestructura; los servicios y el frontend corren en el host.

```bash
git clone https://github.com/Yeistyle11/BeautySpot.git
cd BeautySpot
npm install --legacy-peer-deps     # el flag es obligatorio
npm run docker:up                  # Postgres, Redis y RabbitMQ
for s in services/*/; do [ -f "$s.env.example" ] && cp -n "$s.env.example" "$s.env"; done
# Rellenar los secretos de los .env (ver docs/SETUP.md#variables-de-entorno)
npx turbo build --filter="./packages/*"   # compila los paquetes compartidos
npm run seed                       # datos de desarrollo (opcional)
npm run dev                        # 8 servicios + frontend
```

| Qué               | Dónde                                                     |
| ----------------- | --------------------------------------------------------- |
| Frontend          | <http://localhost:8080>                                   |
| API Gateway       | <http://localhost:3000>                                   |
| Panel de RabbitMQ | <http://localhost:15672> (`beautyspot` / `beautyspot123`) |
| Postgres          | `localhost:5433` (no 5432)                                |

En desarrollo no hay que ejecutar migraciones: TypeORM sincroniza el esquema
desde las entidades. Guía completa y problemas frecuentes en
[docs/SETUP.md](docs/SETUP.md).

## Scripts

```bash
npm run dev                       # turbo dev: 8 servicios + frontend
npm run build                     # turbo build de servicios y paquetes
npm test                          # tests unitarios (Jest, todos los proyectos)
npm run test:coverage             # con cobertura y umbral mínimo
npm run lint                      # ESLint
npm run type-check                # TypeScript
npm run format / format:check     # Prettier
npm run seed                      # datos de desarrollo (--limpiar para rehacer)
npm run dlq                       # inspecciona la cola de eventos fallidos
npm run docker:up / docker:down / docker:logs / docker:restart
```

Tests y su organización: [docs/TESTING.md](docs/TESTING.md).

## Estructura

```
BeautySpot/
├── apps/frontend/          # Next.js 16 (puerto 8080): panel, login y marketplace
├── services/               # los 8 microservicios NestJS (3000-3007)
├── packages/
│   ├── database/           # Config de TypeORM, entidades base, paginación
│   ├── event-types/        # Contrato del bus: nombres y payloads de eventos
│   ├── nest-common/        # Guards, decoradores, outbox, caché, arranque común
│   ├── shared-constants/   # Reglas de negocio con nombre (rate limit, etc.)
│   ├── shared-types/       # Enums e interfaces del dominio (back y front)
│   └── shared-utils/       # Horas, zonas horarias, dinero, texto, teléfonos
├── tools/
│   ├── seed/               # Datos de desarrollo escritos directo en las bases
│   └── dlq/                # Inspección y reproceso de eventos fallidos
├── infra/                  # init de Postgres, Caddy, backups y vigilancia
├── env/                    # Plantillas de entorno de producción
├── docs/                   # Documentación (índice en docs/00-INDICE.md)
├── docker-compose.yml      # Infraestructura de desarrollo
├── docker-compose.test.yml # Infraestructura de tests de integración
└── docker-compose.prod.yml # Producción completa
```

## Funcionalidades

**Gestión del negocio**: negocios y sedes con selector de sede activa, equipo y
asignación de servicios con precio propio, categorías y catálogo, fichas de
cliente con campos configurables por negocio, horarios de atención (incluidos
los que cierran pasada la medianoche).

**Reservas y agenda**: vista día en columnas por profesional, con el tiempo de
procesado y bloqueo rápido desde el hueco. Servicios encadenados con distintos
profesionales, buffer de limpieza, bloqueos con repetición, reserva pública sin
cuenta desde el marketplace, ciclo completo (pendiente → confirmada → en curso →
atendida, con cancelación tipificada, no-show y reprogramación) y recordatorios
a 24 h y 1 h.

**Pagos y facturación**: pagos manuales por varios métodos, caja con corte X y
cierre Z, facturación con IVA y numeración por negocio, PDF descargable,
devoluciones y resumen diario.

**Fidelización**: puntos que se acreditan al atender la cita y se canjean al
cobrar, niveles configurables por negocio y felicitación de cumpleaños.

**Análisis**: KPIs, ticket medio, tasa de retorno, frecuencia de visita,
rentabilidad por servicio, ocupación de agenda y ranking de profesionales.

**Marketplace**: perfiles públicos de negocios y profesionales, búsqueda con
filtros y por cercanía, feed, y reseñas verificadas contra la cita, con
respuesta del negocio, moderación, denuncia y marca de útil.

Lo que falta frente al plan de producto:
[docs/06-ROADMAP.md](docs/06-ROADMAP.md#dónde-está-el-proyecto).

## Roles

| Rol            | Alcance                             |
| -------------- | ----------------------------------- |
| `SUPER_ADMIN`  | Toda la plataforma                  |
| `OWNER`        | Su negocio, incluida la facturación |
| `ADMIN`        | Su negocio, sin facturación         |
| `PROFESSIONAL` | Su agenda y su perfil               |
| `RECEPTIONIST` | Citas, pagos y clientes             |
| `CLIENT`       | Marketplace y sus propias citas     |

El frontend oculta lo que un rol no puede usar, pero quien decide es el backend.
Matriz completa en [docs/08-ROLES-PERMISOS.md](docs/08-ROLES-PERMISOS.md).

## Calidad

- **Prettier** (comillas dobles, punto y coma, ancho 80, LF) y **ESLint 9**.
  `no-explicit-any` es error en servicios y paquetes y aviso en el frontend.
- **Husky + lint-staged**: ESLint y Prettier sobre lo que se commitea.
- **Tests**: unitarios (`*.spec.ts`, con mocks) e integración (`*.int-test.ts`,
  contra Postgres, Redis y RabbitMQ reales). `npm run test:coverage` falla si la
  cobertura baja de 92 % statements, 93 % lines, 80 % functions y 80 %
  branches. Ver [docs/TESTING.md](docs/TESTING.md).
- **CI** (`.github/workflows/tests.yml`): `quality`, `test`, `integration`,
  `changes`, `docker-build`, `publicar` (solo con un tag `v*.*.*`: sube las 9
  imágenes a GHCR) y `ci`, el check agregado que exige `main`. Ver
  [docs/CI-CD.md](docs/CI-CD.md).
- **Idioma**: textos de usuario, comentarios y commits en español.

## Despliegue

`docker-compose.prod.yml` levanta 12 contenedores (infraestructura, 8 servicios
y frontend) a partir de 9 imágenes, que se descargan de GHCR o se construyen en
el servidor. Solo el gateway y el frontend publican puertos, en `127.0.0.1`,
detrás de Caddy (`infra/caddy/Caddyfile`), que pone el HTTPS. Las migraciones
no se ejecutan al arrancar: se aplican con `npm run migration:run:dist` dentro
de cada imagen, y un servicio con migraciones pendientes no arranca.
Procedimiento completo en [DEPLOY.md](DEPLOY.md).

## Documentación

Punto de entrada: [docs/00-INDICE.md](docs/00-INDICE.md).

## Licencia

Propiedad privada. Todos los derechos reservados.

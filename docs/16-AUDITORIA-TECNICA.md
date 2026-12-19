# Auditoría técnica

Estado del proyecto en seguridad, arquitectura, rendimiento, calidad de código e
interfaz, **comprobado contra el código el 19 de diciembre de 2026**. Las cifras
caducan: junto a cada una está cómo volver a medirla.

**Resumen**: la arquitectura es coherente y tiene resueltas las decisiones
difíciles (outbox, invariantes en la base, autorización en cada servicio); la
calidad de código es alta y está sostenida por tests de integración que prueban
lo que un mock no puede ver. No hay vulnerabilidades altas ni críticas en las
dependencias de producción.

---

## 1. Seguridad

### 1.1 Dependencias

```bash
npm audit --omit=dev
```

**5 avisos moderados, ninguno alto ni crítico.** Todos son transitivos y su
arreglo exige un salto de versión mayor:

| Paquete             | Llega por | Arreglo propuesto por npm |
| ------------------- | --------- | ------------------------- |
| `glob`, `minimatch` | `typeorm` | `typeorm` 1.x             |
| `semver`            | `bullmq`  | `bullmq` 6.9              |

El job `quality` del CI corta con `--audit-level=critical`, y Dependabot no
propone saltos mayores (ver [CI-CD.md](CI-CD.md)).

### 1.2 Lo que está bien resuelto

- **Cookies de sesión** (`api-gateway/src/modules/session/session-cookies.ts`):
  `httpOnly`, `SameSite=Lax`, `Secure` en producción, y la de refresh acotada a
  `path=/api/v1/auth/refresh` para que no viaje en cada petición.
- **CSRF por origen** (`session/csrf-origin.guard.ts`): exige origen válido en las
  peticiones mutantes autenticadas por cookie; las que llevan `Authorization`
  pasan. Valida contra la misma lista que CORS.
- **Rotación de refresh con detección de reuso** (`auth.service.ts`): cada refresh
  lleva su `jti` y canjearlo lo retira; presentar uno gastado revoca todas las
  sesiones del usuario.
- **Revocación de JWT** por `tokenVersion`, comprobado en cada petición con Redis
  como caché y auth-service como fuente: perder la caché no revive un token.
- **Rate limit** (`rate-limit/rate-limit.guard.ts`): por IP y, en las rutas de
  credenciales y la reserva pública, también por la cuenta o el contacto que se
  nombra, con un contador por operación (agotar los logins de alguien no le
  impide recuperar la contraseña). Contador atómico con Lua (`INCR`+`EXPIRE`).
  Detalle en [CLAUDE.md](../CLAUDE.md) y [API.md](API.md).
- **Bloqueo por contraseña fallida** (`bloqueos-de-acceso.service.ts`): cuenta
  fallos por cuenta e IP y por cuenta entera, con sentencias condicionadas en la
  base, y la espera se dobla en cada bloqueo encadenado hasta un tope.
- **Aislamiento entre negocios**: el gateway y `BusinessScopeGuard` comprueban que
  el negocio pedido esté entre los del token; el filtro por `businessId` en cada
  consulta lo vigila `aislamiento-de-tenant.spec.ts` (14 excepciones
  justificadas en `SIN_NEGOCIO_A_PROPOSITO`) y, por HTTP, los
  `aislamiento-http.int-test.ts` de core, booking, payment y marketplace. Ver
  [08-ROLES-PERMISOS.md](08-ROLES-PERMISOS.md).
- **Arranque** (`validarEntorno` en `nest-common`): un servicio mal configurado
  muere antes de aceptar tráfico.
- **Cabeceras**: `helmet()` en el backend; en el frontend, CSP en modo bloqueo,
  HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy` y
  `Permissions-Policy` (`next.config.js`, comprobadas por `csp.test.ts`). La CSP
  conserva `'unsafe-inline'` en `script-src` a propósito (ver
  [CLAUDE.md](../CLAUDE.md)).
- **Imágenes remotas**: `IMAGE_HOSTS` sin comodines (dos hosts fijos más
  `NEXT_PUBLIC_IMAGE_HOSTS`), porque las URL de las fotos las escribe el negocio y
  llegan al optimizador de Next.

### 1.3 Límites conocidos

- **No se puede crear un `SUPER_ADMIN`.** El rol existe y los guards lo
  reconocen, pero `ASSIGNABLE_ROLES` lo excluye y `memberships.business_id` es
  `NOT NULL`: asignarlo pide cambiar el modelo.

---

## 2. Arquitectura

Tres decisiones de fondo sostienen el conjunto:

1. **Outbox transaccional.** El evento se escribe en la misma transacción que el
   cambio (auth, core, booking, marketplace y payment tienen `OutboxModule`) y el
   consumidor descarta lo ya aplicado (`IdempotencyModule` en core, booking,
   notification y analytics).
2. **Las invariantes viven en la base.** Una caja abierta por negocio y por sede,
   un cobro vivo por cita, una factura viva por cobro, número de factura único por
   negocio y una reseña por cita son índices únicos (parciales cuando hace
   falta), declarados en la entidad y en la migración; los catálogos son `CHECK`.
   Cada uno tiene su test de integración.
3. **Autoriza cada servicio.** El gateway enruta con un comodín
   (`@All(":service/*splat")`), autentica el token si viene y valida el negocio activo; los
   roles los decide el `@Roles` de cada controlador.

### Deuda

| Qué                                               | Por qué importa                                                                                               |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `booking/appointments.service.ts` (~37 KB)        | Es el fichero más grande del backend; la disponibilidad y la política de reserva ya viven en servicios aparte |
| Filtro por negocio **explícito** en cada consulta | No hay interceptor que lo inyecte; se acepta así y lo vigilan los tests de aislamiento                        |

---

## 3. Rendimiento

- **Disponibilidad del equipo en bloque** (`availability-query.service.ts`):
  horarios, bloqueos y citas se cargan para todo el equipo y se agrupan por
  profesional, en vez de consultar uno a uno.
- **Paginación acotada** (`parsePaginationQuery` en `shared-utils`): `limit` hasta
  100 y `page` hasta 1000 (`MAX_PAGE`), para que nadie pida un `OFFSET` enorme.
- **Índices para los patrones reales**, incluido el parcial
  `idx_appointments_recordatorios` para el worker de recordatorios.
- **Caché en Redis** con dispersión de TTL (`RedisCacheService`): huso del negocio
  (1 h), horario de apertura y política de reserva (10 min), sedes (5 min) y
  cifras del panel de analítica (1 min). Booking olvida el huso y la apertura
  cuando core anuncia el cambio por el bus. El catálogo de servicios y los datos
  fiscales no se cachean, porque de ahí sale lo que se congela en la cita y en la
  factura.
- **Worker de capacidad** (`analytics/capacidad.worker.ts`): resuelve los
  negocios en tandas de cinco, para no competir con las peticiones de usuario.

---

## 4. Calidad de código

Sobre los ficheros de producción (`.ts`/`.tsx` de `services`, `packages`,
`apps/frontend/src` y `tools`, sin tests):

| Métrica          | Valor |
| ---------------- | ----- |
| `TODO` / `FIXME` | 0 / 0 |
| `as any`         | 0     |
| `eslint-disable` | 3     |

```bash
grep -rw "TODO" services/*/src packages/*/src apps/frontend/src tools/*/src --include=*.ts --include=*.tsx | grep -v "spec\|test"
```

`no-explicit-any` es error en servicios y paquetes; el umbral de cobertura rompe
el CI (ver [TESTING.md](TESTING.md#cobertura)).

---

## 5. Interfaz

- **Un solo cliente HTTP** (`lib/api.ts`) que parsea defensivamente y, ante un
  401, hace una sola renovación compartida por todas las peticiones caducadas.
- **Validación Zod en tiempo de ejecución** de lo que llega del backend
  (`lib/swr.ts`), y hooks comunes (`use-crud-resource`, `use-paginated-list`).
- Estados de carga, error y vacío con componentes propios (`loading-state`,
  `error-de-carga`, `empty-state` en `components/ui`).
- La agenda resuelve los nombres de los clientes que tiene en pantalla con
  `GET /core/clients/names?ids=`.

### Ausencias de producto

- No hay modo oscuro (ningún `dark:` en el frontend).
- No hay PWA ni notificaciones push.

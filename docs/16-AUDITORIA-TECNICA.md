# Auditoría técnica

Estado del proyecto en arquitectura, seguridad, rendimiento, calidad de código e
interfaz, **medido contra el código el 11 de agosto de 2026**.

Las cifras de este documento se obtuvieron contando y ejecutando, no leyendo otros
documentos. Caducan: al volver a mirar, hay que volver a medir. Los comandos que
las producen están junto a cada una.

**Resumen**: el proyecto está sano. La arquitectura es coherente y tiene tomadas
las decisiones difíciles; la calidad de código es alta y está sostenida por tests
que prueban lo que importa. El único riesgo de severidad alta **no estaba en el
código propio sino en una dependencia**: Next.js 14.2.35, y de sus 21 avisos había
uno alcanzable por diseño en esta aplicación.

> **Corregido el 12 de agosto de 2026.** Se subió a **Next 16.3.0 con React 19** y
> se acotaron los comodines de `remotePatterns`. Los avisos de producción bajan de
> **6 a 3**, y los tres que quedan (`brace-expansion`, `picomatch`, `typeorm`) solo
> intervienen en build o en un comando de desarrollo. Detalle del cambio en el
> apartado 1.2.

---

## 1. Seguridad

### 1.1 Dependencias — el punto rojo

```bash
npm audit --omit=dev
```

**6 vulnerabilidades: 5 altas y 1 moderada.** Ninguna es de código propio.

| Paquete           | Severidad       | ¿Explotable aquí?                                        |
| ----------------- | --------------- | -------------------------------------------------------- |
| `next` 14.2.35    | alta, 21 avisos | **Parcialmente sí** — ver 1.2                            |
| `postcss`         | alta            | No: solo interviene en build                             |
| `nanoid`          | alta            | No: transitiva de Next, no se alcanza desde una petición |
| `brace-expansion` | alta            | No: herramienta de build                                 |
| `picomatch`       | alta            | No: herramienta de build                                 |
| `typeorm` 0.3.30  | moderada        | No en producción: es `migration:generate`, de desarrollo |

Los cuatro que solo intervienen en build se arreglan con `npm audit fix` sin
ruptura. El de TypeORM afecta a un comando que ejecuta un desarrollador sobre su
propia plantilla.

### 1.2 Next.js: qué aplica y qué no

De los 21 avisos, **la mayoría no aplican a esta aplicación**, y conviene dejarlo
por escrito para no reaccionar al número:

| Familia de aviso                           | ¿Aplica? | Por qué                                            |
| ------------------------------------------ | -------- | -------------------------------------------------- |
| Server Actions (DoS, SSRF, payload)        | **No**   | 0 usos de `"use server"` en todo el frontend       |
| Middleware bypass en Pages Router con i18n | **No**   | Se usa App Router y no hay i18n                    |
| XSS con nonces de CSP                      | **No**   | La CSP no usa nonces (ver 1.4)                     |
| SSRF en rewrites por destino controlado    | **No**   | El `destination` es un literal en `next.config.js` |
| **Optimizador de imágenes (DoS, caché)**   | **Sí**   | Ver abajo                                          |
| Cache poisoning en respuestas RSC          | Parcial  | Aplica al App Router en general                    |

El que importa, y no es casualidad. `apps/frontend/next.config.js:11-22` declara:

```js
const IMAGE_HOSTS = [
  "images.unsplash.com", "res.cloudinary.com",
  "*.googleusercontent.com", "*.amazonaws.com",
  "*.supabase.co", "*.cloudfront.net", ...
];
```

Los comodines están ahí **a propósito**: las fotos (logo, portada, galería, foto
del profesional) se guardan como una URL que teclea el propio negocio. Es decir,
**hay entrada de usuario alimentando al optimizador de imágenes**, que es
exactamente el escenario de los avisos «DoS via Image Optimizer remotePatterns
configuration» y «Unbounded next/image disk cache growth can exhaust storage».

Mitigación de fondo, además de subir de versión: acotar los comodines a los hosts
que se usen de verdad.

#### Qué se hizo (12 de agosto de 2026)

`npm audit` daba como arreglo **`next@16.3.0`, no 15**: el rango vulnerable llega
hasta `16.3.0-preview.10`, así que subir a 15 no habría cerrado nada.

- `next` 14.2.35 → **16.3.0**, `react`/`react-dom` 18.3 → **19**.
- **Los comodines salen de `remotePatterns`**. Quedan dos hosts fijos y el resto se
  declara por despliegue en `NEXT_PUBLIC_IMAGE_HOSTS`. Un `*.amazonaws.com` deja
  que cualquiera sirva lo que quiera desde su bucket, y el optimizador lo
  descarga, procesa y cachea en disco.
- `eslint-config-next` se queda en **15**: la 16 exige ESLint 9 y el monorepo va
  con ESLint 8. El aviso estaba en `next`, no en la config.
- `next lint` desapareció en 16, así que el frontend pasa a invocar `eslint`
  directamente, como el resto de los workspaces.
- `agentRules: false` en `next.config.js`: Next 16 escribe un `AGENTS.md` y un
  `CLAUDE.md` en la carpeta al arrancar, y este repositorio ya tiene el suyo.

Efecto medido: **6 vulnerabilidades → 3**, ninguna alcanzable en tiempo de
ejecución. Salió además una fragilidad propia: un test de registro usaba el
timeout de 1 s que trae `findByText` por defecto y fallaba en la pasada completa
con cobertura, donde hay trece proyectos instrumentados a la vez.

### 1.3 Lo que está bien resuelto

No tocar sin motivo:

- **Cookies de sesión** (`services/api-gateway/src/modules/session/session-cookies.ts`):
  `httpOnly`, `SameSite=Lax`, `Secure` en producción, y el refresh acotado con
  `path=/api/v1/auth/refresh` para que no viaje en cada petición.
- **CSRF por origen** (`session/csrf-origin.guard.ts`): solo exige origen cuando
  la petición es **mutante y viene autenticada por cookie**; las de
  `Authorization` pasan sin comprobación, que es lo correcto. Valida contra la
  misma lista que gobierna CORS.
- **Rotación de refresh con detección de reuso** (`auth.service.ts`): cada refresh
  lleva su `jti` y canjearlo lo retira del conjunto de vivos. Presentar uno ya
  gastado **revoca todas las sesiones del usuario**.
- **Revocación inmediata de JWT**: `tokenVersion` comparado en cada petición, en
  vez de una lista negra token a token. Redis es la caché y auth-service la
  fuente de verdad, así que perder la caché no revive un token revocado.
- **Rate limit** (`rate-limit/rate-limit.guard.ts`): por IP **y por cuenta
  objetivo** en las rutas de credenciales, de modo que un ataque distribuido
  contra un mismo correo se frena aunque cada intento venga de otra IP. La
  cuenta lleva un contador por operación (login, recuperación, reenvío…): agotar
  los logins de alguien no le impide pedir el enlace de recuperación. El
  contador es un script Lua con `INCR`+`EXPIRE` atómicos: por separado, morir
  entre ambos deja la clave sin TTL y bloquea a esa IP para siempre.
- **Bloqueo de cuenta** con espera que se dobla en cada bloqueo encadenado, hasta
  24 h. El contador de fallos lo incrementa la base (`UPDATE … + 1`), así que
  muchos intentos en paralelo no lo esquivan, y restablecer la contraseña levanta
  el bloqueo.
- **Aislamiento de tenant** (`BusinessScopeGuard`): comprueba que el negocio
  pedido esté entre los del token, no solo que la cabecera exista. El filtro por
  `businessId` en cada consulta lo escribe quien programa —TypeORM 0.3 no tiene
  filtros globales—, así que lo vigila
  `packages/database/src/entities/aislamiento-de-tenant.spec.ts`: recorre el
  código de los servicios y exige que toda consulta sobre una tabla con negocio
  lo filtre, o esté en su lista de excepciones con el motivo escrito. Hoy hay 20
  excepciones, todas búsquedas por clave primaria con comprobación posterior de
  pertenencia, por columna única en toda la plataforma (`slug`, `userId`), o
  rutas internas entre servicios.
- **Arranque** (`validarEntorno`): un servicio mal configurado muere antes de
  aceptar tráfico, en vez de fallar petición a petición.
- `helmet`, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`,
  `Permissions-Policy` y HSTS.

### 1.4 Pendientes conocidos

- **La CSP va en `Report-Only`** (`next.config.js:36-38`). Es deliberado: Next
  inyecta scripts y estilos en línea, y aplicarla en bloqueo exige propagar un
  nonce por todo el árbol. En Report-Only se ve qué rompería sin romper nada.
- **No se puede crear un `SUPER_ADMIN`.** El rol existe y los guards lo
  comprueban, pero `memberships.business_id` es `NOT NULL` y el rol sale de la
  primera membresía activa. Asignarlo pide cambio de modelo.

---

## 2. Arquitectura

Es la parte más sólida, y no por el reparto en microservicios —eso es una
decisión de forma— sino por tres decisiones de fondo que a esta altura suelen
faltar:

1. **Outbox transaccional completo.** El evento se escribe en la misma transacción
   que el cambio (auth, core, booking, marketplace, payment) y el consumidor lo
   descarta si ya lo aplicó (`processed_events` en core, booking, notification,
   analytics). El par emisor/receptor está cerrado, no a medias.
2. **Las invariantes viven en la base.** Caja única abierta por sede, cobro único
   vivo por cita, reseña única por cita y número de factura por negocio son
   **índices únicos parciales**, no comprobaciones en código. La comprobación en
   código da el mensaje legible; el índice da la garantía. Cada uno tiene su test
   de integración.
3. **El gateway no autoriza.** Enruta con un comodín (`@All(":service/*splat")`) y
   deja `@Roles` a cada servicio. La alternativa —una tabla de permisos en el
   borde— se desincroniza de los controladores a la primera.

### Deuda arquitectónica

| Qué                                             | Tamaño | Por qué importa                                                                                                    |
| ----------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------ |
| ~~`notification/event-listeners.service.ts`~~   | 35 KB  | ✅ 12 de agosto de 2026: partido en `cuenta`, `agenda`, `cobros` y `cliente`, sobre el envío común `AvisosService` |
| `booking/appointments.service.ts`               | 30 KB  | Ya se partió una vez (disponibilidad y política salieron); vigilarlo                                               |
| Filtro de tenant **explícito** en cada consulta | —      | No hay interceptor que lo inyecte, pero desde el 12 de agosto de 2026 hay un test que lo vigila (ver abajo)        |

---

## 3. Rendimiento

### Lo que está cuidado

- **La agenda del día se resuelve en dos consultas fijas**
  (`availability-query.service.ts`), independientemente del tamaño del equipo. El
  coste no crece con el número de profesionales.
- **La paginación está acotada** (`parsePaginationQuery`): `limit` a 100 y `page`
  a 1000. Sin el tope de página, un `?page=500000&limit=100` genera un `OFFSET` de
  50 millones que Postgres lee y descarta entero.
- **Índices para los patrones reales**, incluido uno **parcial** para el worker de
  recordatorios (`idx_appointments_recordatorios`), que busca por fecha sin acotar
  por negocio y al que ningún otro índice le servía.

  > **13 de septiembre de 2026.** Core suma cuatro índices de expresión: tres GIN
  > de trigramas para la búsqueda de clientes y uno sobre el día y el mes de
  > nacimiento para el sondeo de cumpleaños, que sustituye al de `birth_date`.

- **Caché en Redis** de lo que se consulta en cada petición y cambia poco: huso
  del negocio (1 h), horario de apertura (10 min), resolución de tenant (5 min).

  > **13 de septiembre de 2026.** El inventario creció: política de reserva
  > (10 min), sedes del negocio (5 min) y las seis cifras del panel de métricas
  > (1 min). El huso, la apertura y la política ya no caducan solo por tiempo:
  > core anuncia el cambio por el bus y booking olvida la clave. El catálogo de
  > servicios y los datos fiscales siguen sin cachearse, porque de ahí sale lo que
  > se congela en la cita y en la factura.

- El frontend carga la vista día y el calendario con `dynamic()`, así que no pesan
  en el arranque. Bundle compartido: **87,5 kB**.

### Puntos flojos

1. ~~**`analytics/capacidad.worker.ts`**: una llamada HTTP **por (negocio, día) en
   serie**, y una escritura por profesional dentro.~~ ✅ corregido el 12 de agosto
   de 2026: los negocios se resuelven en tandas de cinco —pequeñas a propósito,
   porque es trabajo de fondo y no debe competir con las peticiones de usuario— y
   la capacidad del equipo entra en un `INSERT` de varias filas. Un negocio que
   falle ya no se lleva por delante la tanda.
2. ~~**51 `findAndCount` frente a 9 `paginate`**: conviene barrer que ninguno
   liste sin límite.~~ ✅ barrido el 12 de agosto de 2026: todos salen del helper
   `paginate` o de un `getManyAndCount` con `skip`/`take`, y los `find` sueltos
   están acotados por negocio, por día o por una lista de ids. El único que crecía
   sin fin era `GET /reviews/mine`, que devolvía el historial entero del cliente;
   ahora responde paginado y acepta `appointmentIds`.

---

## 4. Calidad de código

Medido sobre **575 ficheros de producción** (excluidos tests). Los tests y la
cobertura están tomados el 12 de agosto, ya con las dos correcciones dentro:

| Métrica                      | Valor                                     |
| ---------------------------- | ----------------------------------------- |
| `TODO`                       | 4                                         |
| `FIXME`                      | 0                                         |
| `as any`                     | 3 (2 en el bus de eventos, 1 en un setup) |
| `eslint-disable`             | 3                                         |
| Tests unitarios              | 1870 en 136 suites                        |
| Tests de integración         | 75 en 25 suites                           |
| Cobertura (gate 92/80/80/93) | 92,34 / 81,41 / 83,90 / 93,69             |

> **13 de septiembre de 2026.** Los unitarios son **2942 en 212 suites** y la
> cobertura **92,29 / 80,88 / 83,30 / 93,66**. Las cifras de arriba son las de
> agosto y se dejan como estaban: este documento fecha lo que mide.

`no-explicit-any` es **error** en código de producción y está desactivado solo en
tests, donde los mocks lo usan legítimamente. El gate de cobertura rompe la build,
así que no es decorativo.

Lo que no sale en las métricas y sostiene el conjunto: los comentarios explican
**por qué**, no qué; y hay una regla aplicada de forma consistente —**cada
invariante que un repositorio simulado no puede observar tiene un test de
integración**—. De ahí salen las 10 suites que prueban transacciones, índices y
concurrencia contra Postgres real.

---

## 5. Interfaz

### Lo que está bien

- **Un solo cliente HTTP** (`lib/api.ts`) que parsea defensivamente (un 502
  devuelve HTML, un 204 no devuelve nada) y ante un 401 dispara **una sola
  renovación compartida** para todas las peticiones caducadas a la vez.
- **Validación Zod en tiempo de ejecución** de todo lo que llega del backend
  (`lib/swr.ts`), no solo tipos de compilación.
- Hooks reutilizados (`use-crud-resource`, `use-paginated-list`) en vez de
  reimplementar create/update/delete en cada pantalla.
- Estados de carga, error y vacío con componente propio (`Spinner`,
  `ErrorDeCarga`, `EmptyState`), usados de forma consistente.
- Accesibilidad razonable para el tamaño: **80 `aria-label`, 50 otros `aria-*`, 40
  `role` y 8 `sr-only`** en 121 componentes. 78 usos de breakpoints responsive.

### Defecto encontrado

`apps/frontend/src/app/dashboard/appointments/page.tsx:152`

```ts
const { data: clientsPage } = useApi(showForm ? CLIENTS_KEY : null, ...);
```

La lista de clientes **solo se pide al abrir el formulario de crear cita**, pero
`clientMap` (línea 178) alimenta el nombre del cliente en la lista, en el
calendario y en la vista día. Con el formulario cerrado —el estado normal— **la
agenda muestra «Cliente» en lugar del nombre**.

Y aunque se abra: la petición va acotada a 100, así que en un negocio con más
clientes la mayoría de las citas se queda sin nombre igualmente.

**Corregido el 12 de agosto de 2026.** Core gana `GET /clients/names?ids=`, que
devuelve solo `id` y `name` de los clientes pedidos —como mucho 200 por
consulta—, y la agenda pide los de las citas que tiene en pantalla. La lista del
formulario se sigue usando como complemento para que crear una cita no provoque
un parpadeo.

### Ausencias de producto

- **No hay modo oscuro**: 2 usos de `dark:` en 121 ficheros.
- No hay PWA ni push, pese a estar en la definición de MVP.

---

## 6. Qué hacer, por orden

1. ~~**Subir Next** y acotar los comodines de `remotePatterns`.~~ ✅ hecho el 12 de
   agosto de 2026: Next 16.3.0 + React 19.
2. ~~**Los nombres de cliente en la agenda** y el worker de capacidad.~~ ✅ hecho
   el 12 de agosto de 2026: `GET /core/clients/names?ids=` resuelve los que hay en
   pantalla, y el worker resuelve los negocios en tandas de cinco y escribe la
   capacidad del equipo en una sola sentencia.
3. ~~**Partir `event-listeners.service.ts`**, barrer los `findAndCount` sin límite
   y decidir qué hacer con el filtro de tenant explícito.~~ ✅ hecho el 12 de
   agosto de 2026. Sobre el filtro de tenant se decidió **aceptarlo con un test
   que lo vigile**: automatizarlo obligaría a envolver el repositorio de las 24
   entidades con negocio, y el filtro explícito se lee en el sitio donde importa.
   Lo que faltaba no era el filtro, sino que olvidarlo no se notara.

Fuera de esta lista, y conscientemente: la CSP en `Report-Only` (conviene
decidirla **después** de subir Next, que cambia cómo se inyectan los scripts), el
`SUPER_ADMIN` y el modo oscuro.

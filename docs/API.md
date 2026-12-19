# Referencia de la API — BeautySpot

Todas las rutas HTTP de los 8 servicios, con sus roles: **55 controladores y 239
rutas**, contadas como clases con `@Controller` y decoradores de método
(`@Get`, `@Post`, …) en `services/*/src/**/*.controller.ts`. El comodín del
gateway cuenta como una ruta. No cuenta el `GET /health` de
`packages/nest-common`, una clase compartida que montan los siete
microservicios.

Este documento se escribe a mano a partir de los controladores: **si una ruta no
está aquí, no existe**. Añadir, quitar o cambiar los roles de una ruta obliga a
actualizarlo en el mismo cambio.

## Índice

- [Convenciones](#convenciones)
- [auth-service (3001)](#auth-service-3001)
- [core-service (3002)](#core-service-3002)
- [booking-service (3003)](#booking-service-3003)
- [payment-service (3004)](#payment-service-3004)
- [notification-service (3005)](#notification-service-3005)
- [marketplace-service (3006)](#marketplace-service-3006)
- [analytics-service (3007)](#analytics-service-3007)
- [api-gateway (3000)](#api-gateway-3000)
- [Eventos de RabbitMQ](#eventos-de-rabbitmq)

---

## Convenciones

### URL y enrutado del gateway

Los clientes no llaman a los microservicios: todo pasa por el API Gateway.

```
http://localhost:3000/api/v1/{servicio}/{ruta}
```

El navegador pide `/api/v1/...` a su propio origen y el rewrite de
`apps/frontend/next.config.js` lo reenvía al gateway de `GATEWAY_URL`. Los
componentes de servidor usan la URL absoluta (`apps/frontend/src/lib/api-server.ts`).
Si el despliegue fija `NEXT_PUBLIC_API_URL`, el navegador llama a ese gateway
directamente, en cross-origin.

El gateway quita `/api/v1/{servicio}` y reenvía el resto tal cual: los
microservicios no usan `setGlobalPrefix`. `GET /api/v1/core/businesses` llega a
`http://core:3002/businesses`. Se acepta también la forma con sufijo
(`marketplace-service`), que resuelve al mismo destino.

| `{servicio}`   | Variable de destino        | Puerto |
| -------------- | -------------------------- | ------ |
| `auth`         | `AUTH_SERVICE_URL`         | 3001   |
| `core`         | `CORE_SERVICE_URL`         | 3002   |
| `booking`      | `BOOKING_SERVICE_URL`      | 3003   |
| `payment`      | `PAYMENT_SERVICE_URL`      | 3004   |
| `notification` | `NOTIFICATION_SERVICE_URL` | 3005   |
| `marketplace`  | `MARKETPLACE_SERVICE_URL`  | 3006   |
| `analytics`    | `ANALYTICS_SERVICE_URL`    | 3007   |

En las tablas, las rutas se escriben relativas al servicio (`/businesses`) o al
prefijo que indica el título de la sección.

Cada reenvío pasa por un **circuit breaker** por servicio y un timeout
(`PROXY_TIMEOUT_MS`, más largo para las subidas):

| Situación                                       | Respuesta del gateway                           |
| ----------------------------------------------- | ----------------------------------------------- |
| El servicio responde (también con un 5xx)       | Su estado y su cuerpo; el 5xx cuenta como fallo |
| Se agota el timeout                             | `504 Gateway Timeout`                           |
| Fallo de red, servicio caído o circuito abierto | `503 Service Unavailable`                       |
| Nombre de servicio desconocido                  | `404 Not Found`                                 |

El gateway reenvía `authorization` (o lo construye desde la cookie `bs_access`),
`x-request-id`, `x-client-ip` (la IP que resolvió él), `x-deadline`,
`x-business-id` y `x-branch-id` (sede activa).

### Autenticación

JWT emitido por auth-service:

```http
Authorization: Bearer <access_token>
```

- **Access token**: `JWT_EXPIRES_IN`, 15 minutos por defecto.
- **Refresh token**: `JWT_REFRESH_EXPIRES_IN`, 7 días por defecto; se canjea en
  `POST /api/v1/auth/refresh`.
- El gateway autentica de forma **opcional**: un token válido adjunta el usuario
  y uno ausente o inválido deja pasar la petición como anónima. Decide el
  `JwtAuthGuard` global de cada servicio.
- El frontend no guarda el token. El gateway emite tres cookies que duran lo que
  la sesión de refresco: `bs_access` (httpOnly, el access token), `bs_refresh`
  (httpOnly, solo en `/api/v1/auth/refresh`) y `bs_session` (legible, con rol,
  negocio y vencimiento para hidratar la sesión en el cliente). El token caduca a
  los 15 minutos aunque la cookie siga; `apps/frontend/src/lib/api.ts` lo renueva
  con una única renovación compartida y reintenta. Una renovación rechazada
  borra las tres cookies.
- `logout` y el cambio de contraseña suben el `tokenVersion` del usuario
  (guardado en auth-service y cacheado en Redis), lo que invalida en todos los
  servicios los tokens ya emitidos.

Valores de la columna **Roles**:

| Valor           | Significado                                          |
| --------------- | ---------------------------------------------------- |
| **PÚBLICA**     | `@Public()`: sin token                               |
| **Autenticado** | Cualquier usuario con sesión, sin `@Roles`           |
| Lista de roles  | `@Roles(...)` + `RolesGuard`                         |
| **INTERNA**     | `@Internal()`: exige `x-internal-secret` (ver abajo) |

Una línea «Roles: …» bajo el título de una sección es el `@Roles` de la clase y
vale para todas sus rutas salvo las que la tabla indique.

| Rol            | Alcance                             |
| -------------- | ----------------------------------- |
| `SUPER_ADMIN`  | Toda la plataforma                  |
| `OWNER`        | Su negocio, incluida la facturación |
| `ADMIN`        | Su negocio, sin facturación         |
| `PROFESSIONAL` | Su agenda y su perfil               |
| `RECEPTIONIST` | Citas, pagos y clientes             |
| `CLIENT`       | Marketplace y sus propias citas     |

Matriz completa en [08-ROLES-PERMISOS.md](08-ROLES-PERMISOS.md).

### Multi-tenancy

Multi-tenancy **lógica**: las tablas de negocio llevan `businessId` (ADR-002).
El tenant sale del token, no del subdominio:

- El gateway envía en **`x-business-id`** el negocio del JWT (`businessId`, o el
  primero de `businessIds`).
- Quien trabaja en varios negocios puede mandar `x-business-id` para elegir en
  cuál opera; si no tiene membresía en él, el gateway responde **403**. Solo
  `SUPER_ADMIN` puede pedir cualquiera.
- Las rutas con `@SkipBusinessScope()` (portal del cliente, notificaciones) no
  exigen negocio: el destinatario sale del token.

### Endpoints internos

Las rutas `internal/*` (y `GET /health/detalle` del gateway) son de servicio a
servicio. `InternalSecretGuard` exige:

```http
x-internal-secret: <INTERNAL_API_SECRET>
```

El gateway no reenvía esa cabecera, así que desde fuera responden 403. Se
listan aquí porque son el contrato entre servicios.

### Paginación

Los listados paginados aceptan `?page=` y `?limit=` y responden
`IPaginatedResponse<T>` (`packages/shared-types/src/common.types.ts`):

```json
{
  "data": [],
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 137,
    "totalPages": 7,
    "hasNext": true,
    "hasPrev": false
  }
}
```

No hay otra forma: un listado responde así o con el arreglo a secas. Los
catálogos que el tamaño del negocio ya acota —servicios, profesionales, sedes,
horarios, campos de ficha— devuelven el arreglo y no aceptan `?page=`. En el
frontend corresponden a `paginatedSchema(item)` y `z.array(item)` de
`lib/swr.ts`; elegir el que no toca hace que Zod rechace la respuesta y el
listado se pinte vacío.

### Formato de error

`HttpExceptionFilter` (`packages/nest-common`) normaliza los errores:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Error de validación",
    "details": {
      "validation": ["email debe ser un correo válido"]
    }
  },
  "statusCode": 400,
  "timestamp": "2026-07-25T00:00:00.000Z"
}
```

| HTTP | `error.code`             | Cuándo                                                    |
| ---- | ------------------------ | --------------------------------------------------------- |
| 400  | `VALIDATION_ERROR`       | Falla la validación del DTO, un UUID o un catálogo        |
| 401  | `AUTH_UNAUTHORIZED`      | Sin token, token inválido o expirado                      |
| 403  | `AUTH_FORBIDDEN`         | Autenticado pero sin permiso                              |
| 404  | `NOT_FOUND`              | El recurso no existe                                      |
| 409  | `CONFLICT`               | Choca con algo que ya existe o con otra escritura         |
| 409  | `EDICION_SIMULTANEA`     | Se guarda con un `updatedAt` que ya no es el de la fila   |
| 429  | `RATE_LIMIT_EXCEEDED`    | Pasa del presupuesto de peticiones                        |
| 500  | `INTERNAL_ERROR`         | Fallo no controlado                                       |
| 503  | `INTERNAL_ERROR`         | Otro servicio no responde, o el circuito está abierto     |
| 503  | `RATE_LIMIT_UNAVAILABLE` | Sin Redis, en las rutas de credenciales y reserva pública |

Solo los 5xx se escriben en el log del servidor.

**Edición simultánea.** Los `PATCH`/`PUT` que admiten `updatedAt` (clientes,
servicios, profesionales y el perfil del escaparate) lo usan como la versión con
la que se abrió el formulario: si la fila cambió después, responden **409**
`EDICION_SIMULTANEA` en vez de pisar lo que otra persona guardó. Sin `updatedAt`
se escribe sin cotejar.

---

## auth-service (3001)

Autenticación, usuarios, personal y membresías. Base de datos `beautyspot_auth`.

### Autenticación — `/api/v1/auth`

| Método | Ruta                      | Roles       | Descripción                                    |
| ------ | ------------------------- | ----------- | ---------------------------------------------- |
| POST   | `/register`               | PÚBLICA     | Registra la cuenta de quien reserva            |
| POST   | `/verify-email`           | PÚBLICA     | Confirma el correo y fija la contraseña        |
| POST   | `/verify-email/validez`   | PÚBLICA     | Dice si el token sigue sirviendo, sin gastarlo |
| POST   | `/resend-verification`    | PÚBLICA     | Reenvía el enlace de confirmación              |
| POST   | `/login`                  | PÚBLICA     | Devuelve access y refresh token                |
| POST   | `/refresh`                | PÚBLICA     | Canjea el refresh token por uno nuevo          |
| POST   | `/forgot-password`        | PÚBLICA     | Dispara el correo de recuperación              |
| POST   | `/reset-password/validez` | PÚBLICA     | Dice si el token sigue sirviendo, sin gastarlo |
| POST   | `/reset-password`         | PÚBLICA     | Fija la contraseña con el token del correo     |
| POST   | `/change-password`        | Autenticado | Cambia la contraseña conociendo la actual      |
| POST   | `/logout`                 | Autenticado | Invalida la sesión (sube `tokenVersion`)       |
| GET    | `/me`                     | Autenticado | Usuario del token                              |

`/register` responde `201` con `{ message }` exista o no ya una cuenta con ese
correo, para no delatar qué correos están registrados; si existe, no crea nada y
avisa por correo a su dueño con el enlace de recuperación. No devuelve el
usuario: la cuenta no entra hasta confirmar el correo. Acepta `email`,
`password`, `name` y, opcionales, `phone` y `birthDate` (`YYYY-MM-DD`; se
rechaza un día inexistente, futuro o de hace más de 120 años).

`/verify-email` recibe `{ token, password }`: la contraseña que vale es la que se
elige al confirmar. Gastar el token anula los demás enlaces pendientes.

`/login` cuenta los fallos por cuenta e IP (`x-client-ip`): a los 5 bloquea esa
IP y a los 50 la cuenta entera. Cada bloqueo avisa al titular por correo, y
`/reset-password` los levanta todos. Los correos se normalizan (minúsculas, sin
espacios) en el alta, el login y la recuperación.

### Usuarios y personal — `/api/v1/auth/users`

| Método | Ruta                  | Roles                     | Descripción                                  |
| ------ | --------------------- | ------------------------- | -------------------------------------------- |
| GET    | `/me`                 | Autenticado               | Perfil propio                                |
| PATCH  | `/me`                 | Autenticado               | Actualiza el perfil propio                   |
| GET    | `/memberships`        | Autenticado               | Membresías del usuario                       |
| GET    | `/business`           | OWNER, ADMIN, SUPER_ADMIN | Personal del negocio                         |
| GET    | `/:id/staff`          | OWNER, ADMIN, SUPER_ADMIN | Detalle de un miembro                        |
| POST   | `/staff`              | OWNER, ADMIN, SUPER_ADMIN | Crea un miembro del personal, sin contraseña |
| PATCH  | `/:id/staff`          | OWNER, ADMIN, SUPER_ADMIN | Actualiza un miembro                         |
| POST   | `/:id/reset-password` | OWNER, ADMIN, SUPER_ADMIN | Envía al miembro el correo de recuperación   |
| PATCH  | `/:id/status`         | OWNER, ADMIN, SUPER_ADMIN | Activa o desactiva la membresía del miembro  |

`POST /staff` crea la cuenta sin contraseña utilizable y con el correo sin
confirmar; la persona recibe un enlace (72 h) para elegirla, que como cualquier
enlace de `/reset-password` también confirma el correo.

`POST /:id/reset-password` no recibe cuerpo: dispara al titular el mismo correo
que «olvidé mi contraseña». No se puede sobre el OWNER ni sobre una membresía
inactiva.

`PATCH /:id/staff` protege igual al OWNER. Cambiar el correo de un miembro lo
deja sin verificar, cierra sus sesiones y manda la verificación a la dirección
nueva. Como la cuenta es global y la membresía es del negocio, responde **403**
si el miembro es dueño de algún negocio o tiene otra membresía activa: esos datos
solo los cambia él desde `/me`.

`PATCH /:id/status` actúa sobre **la membresía**, no la cuenta; desactivar cierra
además sus sesiones. El listado de `/business` da `active` como el estado en este
negocio.

`PATCH /me` acepta `name`, `phone`, `avatar` y `birthDate` (`null` la quita),
validados como en el registro. Publica `auth.user.profile-updated` y core copia
nombre, teléfono y fecha de nacimiento a todas las fichas de esa cuenta. Una
ficha cuyo teléfono chocaría con otra del mismo negocio conserva el suyo, y la
que cambia de fecha vuelve a poder recibir la felicitación de ese año.

### Membresías — `/api/v1/auth/memberships`

| Método | Ruta                    | Roles                     | Descripción                                      |
| ------ | ----------------------- | ------------------------- | ------------------------------------------------ |
| POST   | `/`                     | OWNER, ADMIN, SUPER_ADMIN | Invita a un usuario (queda pendiente de aceptar) |
| POST   | `/:id/accept`           | Autenticado               | El invitado acepta su membresía                  |
| PATCH  | `/:id/role`             | OWNER, SUPER_ADMIN        | Cambia el rol de la membresía                    |
| DELETE | `/:id`                  | OWNER, SUPER_ADMIN        | Desactiva la membresía                           |
| GET    | `/business/:businessId` | OWNER, ADMIN, SUPER_ADMIN | Membresías aceptadas del negocio activo          |

`POST /` crea la membresía **pendiente** (`acceptedAt: null`): no da acceso ni
aparece en el token hasta que el propio invitado la acepta. Un ADMIN no puede
conceder OWNER. Invitar a quien fue dado de baja reactiva su membresía con el
rol nuevo, otra vez pendiente; si ya es miembro activo responde **403**, y si
gana otra invitación simultánea, **409**. La membresía del dueño al dar de alta
su negocio (vía interna) nace aceptada.

`GET /business/:businessId` solo responde para el negocio activo del token (o
para SUPER_ADMIN); para otro, **403**.

### Internos

| Método | Ruta                                         | Descripción                                                 |
| ------ | -------------------------------------------- | ----------------------------------------------------------- |
| POST   | `/internal/memberships`                      | Asegura la membresía; valida el DTO y rechaza `SUPER_ADMIN` |
| GET    | `/internal/memberships/business/:businessId` | Quién trabaja en el negocio y con qué rol                   |
| GET    | `/internal/users/:id/token-version`          | Versión de token vigente, para validar sesiones             |
| GET    | `/internal/users/:id/contacto`               | Correo, nombre y fecha de nacimiento de la cuenta           |

`POST /internal/memberships` es idempotente (si ya es miembro activo devuelve esa
membresía) y acepta `invitedBy`, por defecto el propio `userId`. El rol se valida
contra la misma lista asignable que las rutas con sesión: `role: SUPER_ADMIN`
responde **400**. Core la pide para el dueño tras confirmar el alta del negocio,
y auth la asegura otra vez al consumir `core.business.created`.

---

## core-service (3002)

Negocios, sucursales, horarios, profesionales, servicios, clientes e imágenes.
Base de datos `beautyspot_core`.

### Negocios — `/api/v1/core/businesses`

Roles: **OWNER, ADMIN, SUPER_ADMIN**.

| Método | Ruta          | Roles                                                 | Descripción                |
| ------ | ------------- | ----------------------------------------------------- | -------------------------- |
| POST   | `/`           | CLIENT, OWNER, ADMIN, SUPER_ADMIN                     | Crea un negocio            |
| GET    | `/`           | OWNER, ADMIN, SUPER_ADMIN, PROFESSIONAL, RECEPTIONIST | Lista negocios (paginado)  |
| GET    | `/slug/:slug` | OWNER, ADMIN, SUPER_ADMIN, PROFESSIONAL, RECEPTIONIST | Busca por slug             |
| GET    | `/:id`        | los de clase                                          | Detalle                    |
| PATCH  | `/:id`        | los de clase                                          | Actualiza                  |
| DELETE | `/:id`        | OWNER, SUPER_ADMIN                                    | Desactiva (borrado lógico) |

`POST /` admite CLIENT porque quien se registró como cliente puede dar de alta su
negocio. **Siembra el negocio según su `businessType`**: servicios típicos del
sector con duración y precio orientativos, categorías de servicio y de
profesional, y un horario de apertura, en la misma transacción que el negocio.
Lo sembrado se edita y se borra como lo escrito a mano. `sembrar: false` lo deja
en blanco, y un tipo sin plantilla no siembra nada. No crea sucursal.

En `PATCH /:id`, el campo `active` solo lo cambian OWNER y SUPER_ADMIN (403 a un
ADMIN).

### Sucursales — `/api/v1/core/branches`

Roles: **OWNER, ADMIN, SUPER_ADMIN**.

| Método | Ruta   | Roles                                                 | Descripción      |
| ------ | ------ | ----------------------------------------------------- | ---------------- |
| POST   | `/`    | los de clase                                          | Crea sucursal    |
| GET    | `/`    | OWNER, ADMIN, SUPER_ADMIN, RECEPTIONIST, PROFESSIONAL | Lista sucursales |
| GET    | `/:id` | los de clase                                          | Detalle          |
| PATCH  | `/:id` | los de clase                                          | Actualiza        |
| DELETE | `/:id` | los de clase                                          | Desactiva        |

Mientras un negocio no tenga sucursales, sus citas no tienen sede. Con más de
una, la reserva pública pregunta a cuál va el cliente, acota el equipo y las
franjas a esa sede y la guarda en la cita (ver
[Reserva pública](#reserva-pública--apiv1bookingpublic)).

### Horarios — `/api/v1/core/business-hours`

Roles: **OWNER, ADMIN**.

| Método | Ruta              | Roles                      | Descripción                                             |
| ------ | ----------------- | -------------------------- | ------------------------------------------------------- |
| GET    | `/`               | OWNER, ADMIN, RECEPTIONIST | Horario semanal del negocio                             |
| PUT    | `/`               | los de clase               | Reemplaza el horario completo (upsert)                  |
| PATCH  | `/:id`            | los de clase               | Actualiza un tramo                                      |
| GET    | `/especiales`     | los de clase               | Días especiales declarados, del más próximo             |
| POST   | `/especiales`     | los de clase               | Declara un festivo, unas vacaciones o un horario propio |
| DELETE | `/especiales/:id` | los de clase               | Retira un día especial                                  |

Un **día especial** es un rango de fechas con motivo que manda sobre el horario
semanal: `closed: true` cierra el negocio esos días, y `closed: false` con
`openTime`/`closeTime` abre con horario propio. La agenda y la reserva pública no
ofrecen huecos en los días cerrados.

### Ajustes del negocio — `/api/v1/core/business-config`

Roles: **OWNER, ADMIN**. Guardados por clave en `business_config`.

| Método | Ruta            | Roles        | Descripción                                            |
| ------ | --------------- | ------------ | ------------------------------------------------------ |
| GET    | `/facturacion`  | los de clase | Datos fiscales con los que se emiten las facturas      |
| PATCH  | `/facturacion`  | OWNER        | Actualiza los datos fiscales                           |
| GET    | `/reservas`     | los de clase | Reglas de reserva y cancelación                        |
| PATCH  | `/reservas`     | los de clase | Actualiza las reglas de reserva                        |
| GET    | `/fidelizacion` | los de clase | Niveles del programa; los de por defecto si no los hay |
| PATCH  | `/fidelizacion` | los de clase | Reemplaza la escala de niveles                         |

### Profesionales — `/api/v1/core/professionals`

Roles: **OWNER, ADMIN, SUPER_ADMIN**.

| Método | Ruta                       | Roles                                                 | Descripción                           |
| ------ | -------------------------- | ----------------------------------------------------- | ------------------------------------- |
| POST   | `/`                        | los de clase                                          | Crea profesional                      |
| GET    | `/`                        | OWNER, ADMIN, SUPER_ADMIN, PROFESSIONAL, RECEPTIONIST | Lista profesionales                   |
| GET    | `/:id`                     | los de clase                                          | Detalle                               |
| PATCH  | `/:id`                     | los de clase                                          | Actualiza; admite `updatedAt`         |
| POST   | `/:id/services`            | los de clase                                          | Asigna un servicio o cambia su tarifa |
| GET    | `/:id/services`            | los de clase                                          | Servicios que presta                  |
| DELETE | `/:id/services/:serviceId` | los de clase                                          | Quita un servicio                     |
| DELETE | `/:id`                     | los de clase                                          | Elimina                               |
| PATCH  | `/:id/link-user`           | los de clase                                          | Vincula una cuenta de usuario         |
| PATCH  | `/:id/unlink-user`         | los de clase                                          | Desvincula la cuenta                  |

`POST /:id/services` es idempotente: sobre un servicio ya asignado cambia su
tarifa. `customPrice` y `customDuration` son opcionales y **se vacían al
omitirlos**, que es como se indica que ese profesional cobra y dura lo del
catálogo. La agenda y el escaparate leen esa tarifa por
`/internal/services/resolve` y `/public/businesses/:id/services?professionalId=`.

### Servicios — `/api/v1/core/services`

Roles: **OWNER, ADMIN**.

| Método | Ruta   | Roles                                    | Descripción                   |
| ------ | ------ | ---------------------------------------- | ----------------------------- |
| POST   | `/`    | los de clase                             | Crea servicio                 |
| GET    | `/`    | OWNER, ADMIN, PROFESSIONAL, RECEPTIONIST | Lista servicios               |
| GET    | `/:id` | los de clase                             | Detalle                       |
| PATCH  | `/:id` | los de clase                             | Actualiza; admite `updatedAt` |
| DELETE | `/:id` | los de clase                             | Elimina                       |

### Categorías de servicio — `/api/v1/core/service-categories`

| Método | Ruta          | Roles                                                 | Descripción        |
| ------ | ------------- | ----------------------------------------------------- | ------------------ |
| POST   | `/`           | OWNER, ADMIN, SUPER_ADMIN                             | Crea               |
| GET    | `/`           | OWNER, ADMIN, SUPER_ADMIN, PROFESSIONAL, RECEPTIONIST | Lista              |
| GET    | `/:id`        | OWNER, ADMIN, SUPER_ADMIN, PROFESSIONAL, RECEPTIONIST | Detalle            |
| PATCH  | `/:id`        | OWNER, ADMIN, SUPER_ADMIN                             | Actualiza          |
| DELETE | `/:id`        | OWNER, ADMIN, SUPER_ADMIN                             | Elimina            |
| PATCH  | `/:id/toggle` | OWNER, ADMIN, SUPER_ADMIN                             | Activa o desactiva |
| POST   | `/reorder`    | OWNER, ADMIN, SUPER_ADMIN                             | Reordena           |

### Categorías de profesional — `/api/v1/core/categories`

| Método | Ruta                       | Roles                                                 | Descripción               |
| ------ | -------------------------- | ----------------------------------------------------- | ------------------------- |
| POST   | `/`                        | OWNER, ADMIN, SUPER_ADMIN                             | Crea                      |
| GET    | `/`                        | OWNER, ADMIN, SUPER_ADMIN, PROFESSIONAL, RECEPTIONIST | Lista                     |
| GET    | `/:id`                     | OWNER, ADMIN, SUPER_ADMIN, PROFESSIONAL, RECEPTIONIST | Detalle                   |
| PATCH  | `/:id`                     | OWNER, ADMIN, SUPER_ADMIN                             | Actualiza                 |
| DELETE | `/:id`                     | OWNER, ADMIN, SUPER_ADMIN                             | Elimina                   |
| PATCH  | `/:id/toggle`              | OWNER, ADMIN, SUPER_ADMIN                             | Activa o desactiva        |
| GET    | `/:id/professionals-count` | OWNER, ADMIN, SUPER_ADMIN                             | Profesionales que la usan |
| POST   | `/reorder`                 | OWNER, ADMIN, SUPER_ADMIN                             | Reordena                  |

Ambas categorías se listan enteras sin `page`/`limit`; con alguno de los dos,
paginadas (página hasta 1000, límite hasta 100), siempre en el orden del
negocio. `POST /reorder` recibe `{ items: [{ id, sortOrder }] }`, hasta 500 sin
ids repetidos; si alguno no es del negocio responde 404 y no reordena nada.

### Clientes — `/api/v1/core/clients`

| Método | Ruta             | Roles                                    | Descripción                                       |
| ------ | ---------------- | ---------------------------------------- | ------------------------------------------------- |
| POST   | `/`              | OWNER, ADMIN, RECEPTIONIST               | Registra un cliente                               |
| GET    | `/`              | OWNER, ADMIN, RECEPTIONIST, PROFESSIONAL | Lista con búsqueda y paginación                   |
| GET    | `/names?ids=`    | OWNER, ADMIN, RECEPTIONIST, PROFESSIONAL | `id` y `name` de los clientes pedidos (hasta 200) |
| GET    | `/me`            | CLIENT                                   | Su ficha, con el nivel de fidelidad resuelto      |
| PATCH  | `/me`            | CLIENT                                   | Sus datos personales; 404 si reservó de invitado  |
| GET    | `/:id`           | OWNER, ADMIN, RECEPTIONIST               | Detalle                                           |
| PATCH  | `/:id`           | OWNER, ADMIN, RECEPTIONIST               | Actualiza; admite `updatedAt`                     |
| POST   | `/:id/merge`     | OWNER, ADMIN                             | Fusiona otra ficha del mismo cliente en esta      |
| POST   | `/:id/anonymize` | OWNER, ADMIN                             | Derecho de supresión; conserva citas y facturas   |

`GET /` depende de quién pregunte: quien gestiona el negocio ve la cartera
entera; un **PROFESSIONAL** ve solo los clientes que ha atendido, y de cada uno
solo `id` y `name` (Ley 1581 de 2012), y busca solo por nombre. La lista de
fichas atendidas la sirve booking
(`/internal/appointments/professional/:id/client-ids`); si booking no responde,
el listado falla en vez de ampliarse.

`GET /names` da el nombre de los clientes que la agenda tiene en pantalla, sin
depender de la paginación de la cartera.

`GET /me` incluye `nivel` y `siguienteNivel`, resueltos en el servidor contra la
escala de `business-config/fidelizacion`, que el cliente no puede leer.

**Fusionar es definitivo.** `POST /:id/merge` recibe `{ absorbidoId }` y deja en
la ficha de la ruta los puntos sumados, los campos vacíos rellenados, la ficha
configurable combinada sin pisar valores, y como **alias** el teléfono y el
correo de la absorbida, para que una reserva futura con el contacto viejo caiga
en la ficha buena. La absorbida queda marcada (`merged_into_id`) y fuera de la
cartera, sin borrarse. Se rechaza si alguna está anonimizada, si ya se fusionó o
si cada una está vinculada a una cuenta de usuario distinta. Cada servicio
reasigna lo suyo al consumir `core.client.merged`: citas (booking), cobros y
facturas (payment) e historial agregado (analytics, que suma las dos filas). Las
reseñas no cambian: van ligadas a la cuenta de usuario, no a la ficha.

### Campos de ficha — `/api/v1/core/client-fields`

Campos que cada negocio añade a la ficha de sus clientes.

| Método | Ruta   | Roles                                    | Descripción                           |
| ------ | ------ | ---------------------------------------- | ------------------------------------- |
| POST   | `/`    | OWNER, ADMIN                             | Define un campo                       |
| GET    | `/`    | OWNER, ADMIN, RECEPTIONIST, PROFESSIONAL | Lista; `?activos=false` incluye bajas |
| PATCH  | `/:id` | OWNER, ADMIN                             | Actualiza                             |
| DELETE | `/:id` | OWNER, ADMIN                             | Da de baja; los valores se conservan  |

### Imágenes — `/api/v1/core/images` y `/api/v1/core/public/images`

| Método | Ruta                                                   | Roles                     | Descripción                                          |
| ------ | ------------------------------------------------------ | ------------------------- | ---------------------------------------------------- |
| POST   | `/images`                                              | OWNER, ADMIN, SUPER_ADMIN | Sube una imagen (multipart: `archivo`, `proposito`)  |
| GET    | `/public/images/negocios/:negocio/:proposito/:archivo` | PÚBLICA                   | Sirve una imagen subida (en el frontend, `/media/…`) |

Las imágenes del negocio (logo, portada, galería, historia y foto de cada
profesional) se suben como archivo; ningún formulario acepta una URL externa.
`proposito` es `logo`, `portada`, `galeria`, `historia` o `profesional`. El
archivo, de hasta 5 MB, tiene que ser JPEG, PNG o WebP **por su contenido**. Se
gira según la cámara, se reduce al tamaño de su uso (512 px logo y foto, 1200
historia, 1600 galería, 1920 portada), se le quitan los metadatos —GPS incluido—
y se guarda como WebP con nombre nuevo. Responde `{ url, ancho, alto }` con la
URL `/media/negocios/…`, que el formulario guarda después con su PATCH: subir no
cambia ningún dato.

Al guardar, el servicio acepta solo imágenes subidas por ese negocio (400 si es
una URL externa, 403 si es de otro negocio), salvo la que ya estaba guardada. La
imagen reemplazada o quitada se borra del almacén. El gateway reenvía la subida
en streaming, corta con **413** lo que declare más de 6 MB y la cuenta en un
presupuesto de subidas propio. La lectura lleva caché inmutable de un año.

### Públicas — `/api/v1/core/public`

Roles: **PÚBLICA**. Alimentan el marketplace y la reserva pública.

| Método | Ruta                            | Descripción               |
| ------ | ------------------------------- | ------------------------- |
| GET    | `/businesses`                   | Negocios publicados       |
| GET    | `/businesses/slug/:slug`        | Negocio por slug          |
| GET    | `/businesses/:id/services`      | Servicios del negocio     |
| GET    | `/businesses/:id/horarios`      | Jornadas activas por día  |
| GET    | `/businesses/:id/branches`      | Sedes activas del negocio |
| GET    | `/businesses/:id/professionals` | Profesionales del negocio |

- `/horarios` devuelve `dayOfWeek`, `openTime` y `closeTime` de cada jornada
  activa; el asistente de reserva lo usa para proponer el primer día abierto.
- `/branches` devuelve nombre, dirección, ciudad y teléfono de cada sede activa.
  Con una sola sede el asistente no pregunta; con varias, elegirla es
  obligatorio.
- `/professionals?branchId=` devuelve solo a quien atiende en esa sede.
- `/services?professionalId=` devuelve el **precio y la duración de ese
  profesional**, los que la agenda aplicará. Sin él, los del catálogo, con
  `precioVariable` en los servicios que algún profesional cobra o dura distinto.
  Un `professionalId` de otro negocio responde 400.

### Internos

| Método | Ruta                                      | Descripción                                                                                     |
| ------ | ----------------------------------------- | ----------------------------------------------------------------------------------------------- |
| GET    | `/internal/businesses/resolve?slug=`      | Negocio por slug (sin consumidor en el repo)                                                    |
| POST   | `/internal/businesses/names`              | Nombres de varios negocios, para etiquetar listas                                               |
| GET    | `/internal/businesses/:id/imagenes`       | Logo y portada, que el escaparate copia al darse de alta                                        |
| POST   | `/internal/businesses`                    | Crea un negocio a petición de otro servicio (sin consumidor en el repo)                         |
| POST   | `/internal/images/descartar`              | Borra del almacén imágenes que otro servicio dejó sin uso; solo las de ese negocio              |
| POST   | `/internal/clients/find-or-create`        | Busca o crea la ficha de quien reserva; 409 si el contacto ya es de otra ficha                  |
| GET    | `/internal/clients/:id/puntos`            | Puntos disponibles                                                                              |
| POST   | `/internal/clients/:id/puntos/reservar`   | Descuenta los puntos de un intento de cobro (`solicitudId`) si alcanzan; idempotente; 409 si no |
| POST   | `/internal/clients/:id/puntos/devolver`   | Devuelve los puntos del intento si siguen reservados                                            |
| GET    | `/internal/clients/names`                 | Nombre de los clientes pedidos, acotado al negocio                                              |
| GET    | `/internal/clients/by-user/:userId`       | Fichas del usuario, una por negocio donde reservó                                               |
| GET    | `/internal/clients/search`                | Ids que casan con un texto; con `soloNombre=true` no mira correo ni teléfono                    |
| GET    | `/internal/profiles/resolve`              | Resuelve perfiles; cliente y profesional exigen `businessId` (400 sin él)                       |
| GET    | `/internal/profiles/professional-by-user` | Perfil profesional activo del usuario en el negocio, o `null`                                   |
| GET    | `/internal/branches`                      | Sedes activas del negocio                                                                       |
| GET    | `/internal/branches/:id/professionals`    | Quién atiende en una sede, acotado al negocio                                                   |
| GET    | `/internal/business-hours`                | Horario semanal de apertura                                                                     |
| GET    | `/internal/business-hours/dia`            | Apertura de una fecha, resuelta contra los días especiales                                      |
| POST   | `/internal/services/resolve`              | Precio y duración reales de los servicios de una cita                                           |

**Qué identifica a quien reserva en `find-or-create`.** Recibe `userId` y
`userEmail`; el correo solo identifica si viaja junto al usuario, porque es el
que acredita el token. Busca primero la ficha del usuario y, si no tiene, la que
lleve ese correo. `email` y `phone` del cuerpo solo dicen cómo avisar, salvo en
la reserva de invitado (sin `userId`), donde la ficha se busca por ellos. El
**409** no dice de quién es la ficha que estorba. Con `userId`, la ficha que nace
o se vincula sin fecha de nacimiento toma la de la cuenta
(`GET /internal/users/:id/contacto` de auth); si auth no responde, sigue sin ella.

---

## booking-service (3003)

Citas, disponibilidad y bloqueos. Base de datos `beautyspot_booking`. Publica sus
eventos con el patrón Outbox.

### Citas — `/api/v1/booking/appointments`

| Método | Ruta                  | Roles                                    | Descripción                              |
| ------ | --------------------- | ---------------------------------------- | ---------------------------------------- |
| POST   | `/`                   | OWNER, ADMIN, RECEPTIONIST               | Crea cita                                |
| POST   | `/walk-in`            | OWNER, ADMIN, RECEPTIONIST               | Registra un walk-in                      |
| GET    | `/availability`       | PÚBLICA                                  | Huecos disponibles                       |
| GET    | `/`                   | OWNER, ADMIN, RECEPTIONIST, PROFESSIONAL | Lista citas (paginado)                   |
| GET    | `/resumen-por-estado` | OWNER, ADMIN, RECEPTIONIST, PROFESSIONAL | Citas por estado y `VENCIDAS`            |
| GET    | `/:id`                | OWNER, ADMIN, RECEPTIONIST, PROFESSIONAL | Detalle                                  |
| POST   | `/:id/confirm`        | OWNER, ADMIN, PROFESSIONAL, RECEPTIONIST | `PENDING` → `CONFIRMED`, solo si no pasó |
| POST   | `/:id/start`          | OWNER, ADMIN, PROFESSIONAL               | Marca en curso                           |
| POST   | `/:id/complete`       | OWNER, ADMIN, PROFESSIONAL, RECEPTIONIST | Completa y suma fidelidad                |
| POST   | `/:id/cancel`         | OWNER, ADMIN, RECEPTIONIST               | Cancela con motivo                       |
| POST   | `/:id/no-show`        | OWNER, ADMIN, PROFESSIONAL, RECEPTIONIST | Marca no presentado                      |
| PATCH  | `/:id/reschedule`     | OWNER, ADMIN, RECEPTIONIST               | Reprograma                               |

`GET /availability` acepta `professionalId` (la agenda de uno) o `businessId`
(la unión de todo el equipo); con `businessId` admite `branchId`, que acota las
franjas al equipo de esa sede.

Un **walk-in** es quien entró sin cita y ya se atendió. No lleva fecha —la pone
el servicio, solo el día en curso del negocio—, exige una hora **ya pasada** y no
pasa por la disponibilidad ni por el control de solapes. Nace `COMPLETED`, con
sus puntos de fidelidad, y publica los eventos de cita creada y atendida.

Una cita cuya hora ya pasó no se confirma: se completa o se marca no presentado.
Por eso `/:id/complete` admite también `PENDING`, y el listado acepta
`?vencidas=true` (pendientes y confirmadas cuya hora pasó). `resumen-por-estado`
las cuenta bajo `VENCIDAS`, que no es un estado de la cita.

Un PROFESSIONAL ve la agenda entera pero solo **opera sus citas**: confirmar,
empezar, completar y no presentado responden **403** si la cita es de otro y no
tiene ninguna de sus líneas. Su `search` mira solo el nombre del cliente.

`search` resuelve el cliente en core: si core no responde, el listado y el
resumen con `search` responden **503**. Crear una cita o un walk-in exige que
`clientId` sea una ficha del negocio (400 si no).

Cada cambio de estado se escribe condicionado al estado que tenía la cita: si
otra petición lo cambió entretanto, responde **409** y no emite evento. Solo se
cancela lo que sigue vivo (`PENDING`, `CONFIRMED`, `IN_PROGRESS`); una cita
atendida, cancelada o **no presentado** responde 400, porque el no-show es el
registro que sostiene la política de plantones.

#### Portal del cliente — `/api/v1/booking/appointments/mine`

El destinatario sale del token (`@SkipBusinessScope()`). Estas rutas respetan la
antelación mínima de cancelación del negocio.

| Método | Ruta                   | Roles  | Descripción                            |
| ------ | ---------------------- | ------ | -------------------------------------- |
| POST   | `/mine`                | CLIENT | Reserva desde el escaparate con sesión |
| GET    | `/mine`                | CLIENT | Sus citas                              |
| GET    | `/mine/:id`            | CLIENT | Detalle de una cita suya               |
| POST   | `/mine/:id/cancel`     | CLIENT | Cancela una cita suya                  |
| PATCH  | `/mine/:id/reschedule` | CLIENT | Reagenda una cita suya                 |

`POST /mine` liga la ficha del negocio a la cuenta de quien reserva; de ese
vínculo dependen _Mis Citas_, _Mis Facturas_ y poder reseñar. El cuerpo es el de
la reserva pública, pero **el usuario sale del token**: enviar `userId` se
rechaza. Sin sesión se usa `POST /booking/public/appointments`. Ambas responden
**409** si el correo o el teléfono ya es de otra ficha de ese negocio.

### Disponibilidad — `/api/v1/booking/professionals/:professionalId/availability`

Roles: **OWNER, ADMIN, PROFESSIONAL**.

| Método | Ruta | Roles        | Descripción                            |
| ------ | ---- | ------------ | -------------------------------------- |
| GET    | `/`  | los de clase | Disponibilidad semanal del profesional |
| POST   | `/`  | OWNER, ADMIN | Reemplaza la semana completa           |

El token no permite comprobar que el profesional de la URL sea el propio, por eso
reemplazar la semana queda en OWNER y ADMIN. Al consumir
`core.professional.created`, booking crea una disponibilidad por defecto de lunes
a domingo, 09:00–18:00.

### Bloqueos — `/api/v1/booking`

| Método | Ruta                                                     | Roles                      | Descripción                                  |
| ------ | -------------------------------------------------------- | -------------------------- | -------------------------------------------- |
| GET    | `/blocked-slots?date=&hasta=`                            | OWNER, ADMIN, RECEPTIONIST | Bloqueos de todo el equipo en el día o rango |
| GET    | `/professionals/:professionalId/blocked-slots`           | OWNER, ADMIN               | Bloqueos del profesional                     |
| POST   | `/professionals/:professionalId/blocked-slots`           | OWNER, ADMIN               | Crea bloqueo; con repetición, uno por día    |
| DELETE | `/professionals/:professionalId/blocked-slots/:id`       | OWNER, ADMIN               | Elimina un bloqueo (solo ese día)            |
| DELETE | `/professionals/:professionalId/blocked-slots/:id/serie` | OWNER, ADMIN               | Elimina la serie entera                      |

`GET /blocked-slots` alimenta las vistas día y semana de la agenda; `hasta`
(incluido) es opcional y sin él devuelve los de `date`.

`POST` responde siempre con **una lista**. Con `repeticion` (`DIARIA` o
`SEMANAL`) hace falta `repetirHasta`, y se crea un bloqueo por día del rango,
hasta 366. Si alguno de esos días tiene una cita viva bajo la franja no se guarda
ninguno, y el error nombra los días en conflicto.

### Reserva pública — `/api/v1/booking/public`

| Método | Ruta            | Roles   | Descripción                              |
| ------ | --------------- | ------- | ---------------------------------------- |
| POST   | `/appointments` | PÚBLICA | Reserva desde el marketplace, sin cuenta |

Exige **al menos una vía de contacto**: `guestEmail` o `guestPhone` (validado con
el mismo formato que la ficha de cliente).

**`branchId` indica a qué sede va el cliente** y, con más de una sede, hace falta
de hecho: sin él la cita nace sin local. El alta comprueba que la sede sea del
negocio y, si se reserva «con cualquier profesional», elige solo entre el equipo
de esa sede. Vale igual para `POST /appointments/mine`.

### Internos

| Método | Ruta                                                              | Descripción                            |
| ------ | ----------------------------------------------------------------- | -------------------------------------- |
| GET    | `/internal/appointments/professional/:professionalId/has-history` | Si el profesional tiene historial      |
| GET    | `/internal/appointments/professional/:professionalId/client-ids`  | Fichas que ha atendido (tope 500)      |
| GET    | `/internal/appointments/capacidad`                                | Minutos disponibles del equipo ese día |
| GET    | `/internal/appointments/:appointmentId/cobro`                     | Importe, estado y cliente de la cita   |
| GET    | `/internal/appointments/:appointmentId/resenable`                 | Si el usuario puede reseñar esa cita   |

---

## payment-service (3004)

Pagos manuales, facturas y caja. Base de datos `beautyspot_payment`. Publica sus
eventos con el patrón Outbox.

### Pagos — `/api/v1/payment/payments`

| Método | Ruta             | Roles                      | Descripción                       |
| ------ | ---------------- | -------------------------- | --------------------------------- |
| POST   | `/`              | OWNER, ADMIN, RECEPTIONIST | Registra pago                     |
| GET    | `/`              | OWNER, ADMIN, RECEPTIONIST | Lista pagos (paginado)            |
| GET    | `/cobradas`      | OWNER, ADMIN, RECEPTIONIST | De unas citas, cuáles ya se cobró |
| GET    | `/daily-summary` | OWNER, ADMIN               | Resumen del día                   |
| GET    | `/:id`           | OWNER, ADMIN, RECEPTIONIST | Detalle                           |
| PATCH  | `/:id`           | OWNER, ADMIN               | Corrige el cobro                  |
| POST   | `/:id/refund`    | OWNER, ADMIN               | Procesa devolución                |

El listado filtra por `status`, `method` (incluye las líneas de un cobro
repartido), `from` + `to` y la sede activa. `sinFactura=true` deja fuera los
cobros con una factura no anulada.

**Registrar.** Con `appointmentId`, el importe tiene que coincidir con el de la
cita (descontados puntos y descuento), el `clientId` tiene que ser el de la cita,
la cita no se cobra dos veces mientras el cobro siga vivo (**409**) ni si está
cancelada o no asistida (**400**), y `payment.registered` sale con los servicios
vendidos. Sin él es una venta suelta y `clientId` tiene que ser una ficha del
negocio. Ambos ids son UUID. Además de `amount` (lo cobrado por los servicios):

- **`descuentoComercial`** con **`motivoDescuento`** obligatorio. Solo OWNER y
  ADMIN; recepción recibe 403. Es distinto del canje de puntos (`puntosUsados`).
- **`propina`**: se suma a lo que entra, no es venta ni se factura, y se atribuye
  al profesional de la cita.
- **`metodos`**: reparto entre medios, lista de `{ method, amount }` de hasta
  cuatro sin repetir medio, que suma `amount` + `propina`. El cobro se guarda con
  `method: "MIXED"` y la caja recibe un movimiento por medio.

`puntosUsados` los reserva core antes de registrar. Su 409 (saldo insuficiente o
cliente de otro negocio) se traduce a **400**; cualquier otro fallo de core
responde **503**.

**Corregir.** `PATCH /:id` cambia importe, método, referencia o notas, exige
`reason` (queda escrito con quién y cuándo) y solo se admite mientras siga
abierta la sesión de caja que recogió el cobro; después, la vía es la
devolución. Un cobro repartido no se corrige. El movimiento de caja se ajusta en
la misma transacción, y un cambio de importe emite `payment.payment.corrected`.

**Devolver.** `POST /:id/refund` actúa sobre un cobro `COMPLETED` o
`PARTIALLY_REFUNDED` de hace 30 días como máximo. Sin `refundAmount` devuelve
todo lo que queda; con él, nunca más (**400**). Las devoluciones se acumulan: el
cobro queda `PARTIALLY_REFUNDED` mientras falte algo y `REFUNDED` al cubrirlo.
Del cajón sale como mucho el efectivo que entró menos lo ya devuelto. Un cobro
devuelto en parte se factura por lo que se quedó el negocio.

`GET /cobradas?appointmentIds=` (separados por comas, máximo 100) responde con
los que ya tienen cobro.

### Facturas — `/api/v1/payment/invoices`

Roles: **OWNER, ADMIN**.

| Método | Ruta            | Roles                      | Descripción                   |
| ------ | --------------- | -------------------------- | ----------------------------- |
| POST   | `/`             | OWNER, ADMIN, RECEPTIONIST | Crea factura                  |
| GET    | `/`             | OWNER, ADMIN, RECEPTIONIST | Lista facturas                |
| GET    | `/mine`         | CLIENT                     | Sus facturas, desde el portal |
| GET    | `/mine/:id/pdf` | CLIENT                     | Descarga el PDF de una suya   |
| GET    | `/:id`          | los de clase               | Detalle                       |
| PATCH  | `/:id/status`   | los de clase               | Cambia el estado              |
| GET    | `/:id/pdf`      | OWNER, ADMIN, RECEPTIONIST | Descarga el PDF               |

`POST /` emite de dos maneras. Con **`paymentId`**, sale de un cobro completado:
cliente y líneas se toman de él y el importe cobrado es el **total** con el
impuesto dentro. Con **`clientId` + `items`** se factura a mano y el impuesto se
suma sobre las líneas; `clientId` tiene que ser una ficha del negocio. Un cobro
se factura una vez (`uq_invoices_cobro`, sin contar las anuladas): repetir
responde 409. RECEPTIONIST solo emite con `paymentId` (403 sin él).

El tipo impositivo sale de `facturacion.tasaDeImpuesto` del negocio (porcentaje;
sin configurar, el IVA colombiano) y **cada factura lo congela**. Si core no
responde, `POST /` falla con **503** sin consumir número.

Al completar una cita con «Emitir factura del cobro», el panel encadena
`POST /booking/appointments/:id/complete`, `POST /payment/payments` y
`POST /payment/invoices` con el `paymentId` devuelto.

### Caja — `/api/v1/payment/cash-register`

Roles: **OWNER, ADMIN, RECEPTIONIST**.

| Método | Ruta                          | Descripción                          |
| ------ | ----------------------------- | ------------------------------------ |
| POST   | `/open`                       | Abre sesión de caja                  |
| POST   | `/:id/close`                  | Cierra con arqueo                    |
| POST   | `/:id/movements`              | Registra movimiento                  |
| GET    | `/active`                     | Sesión abierta actual                |
| GET    | `/history`                    | Histórico de sesiones (paginado)     |
| GET    | `/history/resumen-por-estado` | Cuántas sesiones abiertas y cerradas |
| GET    | `/:id/corte`                  | Corte X: arqueo parcial sin cerrar   |
| GET    | `/:id/summary`                | Resumen de una sesión                |

Hay **una caja abierta por sede**, y una sola sin sede en los negocios sin
sucursales. Lo garantizan los índices únicos parciales
`uq_cash_sessions_open_per_branch` y `uq_cash_sessions_open_per_business`
(`WHERE closed_at IS NULL`), declarados en la entidad y en las migraciones, no
solo la comprobación en código.

### Internos

| Método | Ruta                                                        | Descripción                                                                  |
| ------ | ----------------------------------------------------------- | ---------------------------------------------------------------------------- |
| GET    | `/internal/invoices/:id/pdf?businessId=`                    | PDF de la factura, que adjunta el correo de la factura                       |
| GET    | `/internal/payments/por-solicitud/:solicitudId?businessId=` | `{ existe }`: si el intento de cobro se registró (barrido de canjes de core) |

---

## notification-service (3005)

Notificaciones in-app, preferencias y correo. Base de datos
`beautyspot_notification`.

### Notificaciones — `/api/v1/notification/notifications`

Roles: **OWNER, ADMIN, PROFESSIONAL, CLIENT**. El destinatario sale del token
(`@SkipBusinessScope()`); el negocio solo acota el listado, así que el cliente
final las ve todas.

| Método | Ruta             | Descripción                |
| ------ | ---------------- | -------------------------- |
| GET    | `/`              | Notificaciones del usuario |
| GET    | `/unread-count`  | Número de no leídas        |
| POST   | `/:id/read`      | Marca una como leída       |
| POST   | `/mark-all-read` | Marca todas como leídas    |

### Preferencias — `/api/v1/notification/notification-preferences`

Roles: **OWNER, ADMIN, PROFESSIONAL**.

| Método | Ruta | Descripción               |
| ------ | ---- | ------------------------- |
| GET    | `/`  | Preferencias del usuario  |
| POST   | `/`  | Crea o actualiza (upsert) |

### Internos

El correo sale por SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`,
`SMTP_PASS`).

| Método | Ruta                                        | Descripción                                       |
| ------ | ------------------------------------------- | ------------------------------------------------- |
| POST   | `/internal/notifications`                   | Crea una notificación a petición de otro servicio |
| POST   | `/internal/emails/appointment/confirmation` | Correo de confirmación de cita                    |
| POST   | `/internal/emails/appointment/reminder-24h` | Recordatorio 24 h antes                           |
| POST   | `/internal/emails/appointment/reminder-1h`  | Recordatorio 1 h antes                            |
| POST   | `/internal/emails/appointment/cancelled`    | Cita cancelada                                    |
| POST   | `/internal/emails/invoice`                  | Factura                                           |
| POST   | `/internal/emails/password-reset`           | Recuperación de contraseña                        |
| POST   | `/internal/emails/welcome`                  | Bienvenida                                        |
| POST   | `/internal/emails/monthly-report`           | Informe mensual                                   |

---

## marketplace-service (3006)

Perfiles públicos, búsqueda, feed y reseñas. Base de datos
`beautyspot_marketplace`.

### Perfil del negocio (gestión) — `/api/v1/marketplace/business-profiles`

Roles: **OWNER, ADMIN** en todas.

| Método | Ruta              | Descripción                                    |
| ------ | ----------------- | ---------------------------------------------- |
| GET    | `/`               | Perfil del negocio propio                      |
| POST   | `/`               | Da de alta el perfil                           |
| PUT    | `/config`         | Actualiza la configuración; admite `updatedAt` |
| POST   | `/gallery`        | Añade imágenes subidas a la galería, hasta 24  |
| PUT    | `/gallery`        | Actualiza una imagen                           |
| DELETE | `/gallery/:index` | Quita una imagen                               |
| POST   | `/publish`        | Publica el perfil                              |
| POST   | `/unpublish`      | Lo retira del marketplace                      |

`POST /` es el alta desde el panel; `/internal/business-profiles/sync` es la
sincronización entre servicios, que recibe el negocio en el cuerpo. El perfil
nace en borrador y sale a la portada con `POST /publish`. El slug se deriva del
nombre si no se manda (numerando al chocar); uno escrito se respeta o se rechaza
con 409. También responde 409 si el negocio ya tiene perfil. El alta copia el
logo y la portada del negocio en core. La galería y la imagen de la historia solo
aceptan imágenes subidas por el negocio (ver
[Imágenes](#imágenes--apiv1coreimages-y-apiv1corepublicimages)); la que se quita
se borra del almacén. El cotejo de `updatedAt` en `PUT /config` va bajo bloqueo
de la fila.

### Perfiles públicos — `/api/v1/marketplace/profiles`

Roles: **PÚBLICA**.

| Método | Ruta                                     | Descripción                      |
| ------ | ---------------------------------------- | -------------------------------- |
| GET    | `/:slug`                                 | Perfil público del negocio       |
| GET    | `/:slug/professionals/:professionalSlug` | Perfil público de un profesional |

### Perfiles de profesional — `/api/v1/marketplace/professional-profiles`

| Método | Ruta                          | Roles        | Descripción                |
| ------ | ----------------------------- | ------------ | -------------------------- |
| PUT    | `/:professionalId`            | OWNER, ADMIN | Actualiza el perfil        |
| PUT    | `/:professionalId/visibility` | OWNER, ADMIN | Muestra u oculta el perfil |

### Búsqueda y feed — `/api/v1/marketplace`

| Método | Ruta      | Roles   | Descripción                       |
| ------ | --------- | ------- | --------------------------------- |
| GET    | `/search` | PÚBLICA | Búsqueda con filtros, paginada    |
| GET    | `/feed`   | PÚBLICA | Feed de actividad del marketplace |

`/search` responde `{ data, meta }`; con `type=all` la página trae seguidas la de
negocios y la de profesionales, y `meta.total` es la suma. El texto (`q`, `city`)
admite 100 caracteres e ignora tildes y mayúsculas. Búsqueda y feed se cachean 60
segundos por combinación de filtros.

### Reseñas — `/api/v1/marketplace/reviews`

| Método | Ruta                            | Roles        | Descripción                                   |
| ------ | ------------------------------- | ------------ | --------------------------------------------- |
| POST   | `/`                             | CLIENT       | Crea reseña; el negocio lo aporta la cita     |
| GET    | `/business/:businessId/summary` | PÚBLICA      | Resumen y media de valoración                 |
| GET    | `/business/:businessId`         | PÚBLICA      | Reseñas del negocio, paginadas                |
| GET    | `/mine`                         | CLIENT       | Las que ha escrito, paginadas                 |
| GET    | `/appointment/:appointmentId`   | CLIENT       | Lo que el propio cliente opinó de esa cita    |
| GET    | `/:id`                          | PÚBLICA      | Detalle                                       |
| PATCH  | `/:id`                          | CLIENT       | Corrige la suya; no cambia cita ni negocio    |
| DELETE | `/:id`                          | CLIENT       | Borra la suya; la cita vuelve a ser reseñable |
| POST   | `/:id/respond`                  | OWNER, ADMIN | Responde a una reseña                         |
| PATCH  | `/:id/respond`                  | OWNER, ADMIN | Reescribe la respuesta                        |
| DELETE | `/:id/respond`                  | OWNER, ADMIN | Retira la respuesta                           |
| POST   | `/:id/report`                   | Autenticado  | Denuncia; una por usuario y reseña            |
| PATCH  | `/:id/moderar`                  | OWNER, ADMIN | Oculta o vuelve a publicar                    |
| POST   | `/:id/helpful`                  | Autenticado  | Marca como útil; un voto por usuario          |
| DELETE | `/:id/helpful`                  | Autenticado  | Quita la marca                                |

Una reseña son estrellas y comentario, sin fotos. Los listados públicos responden
`{ data, meta }` sin el cliente, la cita ni el recuento de denuncias. Ocultar una
reseña la retira del listado público pero **sigue contando en la media y el
total**: la moderación retira insultos o datos personales, no sube la nota.
`GET /mine?appointmentIds=` (separados por comas, máximo 200) responde solo por
esas citas.

### Internos

| Método | Ruta                                                   | Descripción                     |
| ------ | ------------------------------------------------------ | ------------------------------- |
| POST   | `/internal/business-profiles/sync`                     | Sincroniza el perfil desde core |
| GET    | `/internal/business-profiles/id/:id`                   | Perfil por id                   |
| GET    | `/internal/professional-profiles/business/:businessId` | Profesionales de un negocio     |
| GET    | `/internal/professional-profiles/:id`                  | Profesional por id              |

---

## analytics-service (3007)

KPIs, métricas y reportes. Base de datos `beautyspot_analytics`. Roles en los
tres controladores: **SUPER_ADMIN, OWNER, ADMIN**.

### Dashboard — `/api/v1/analytics/dashboard`

| Método | Ruta                 | Descripción                                      |
| ------ | -------------------- | ------------------------------------------------ |
| GET    | `/kpis`              | KPIs del periodo, con el anterior si se compara  |
| GET    | `/top-professionals` | Ranking de profesionales del periodo             |
| GET    | `/revenue-chart`     | Serie de ingresos para la gráfica (`days`)       |
| GET    | `/retencion`         | Tasa de retorno y frecuencia de visita           |
| GET    | `/servicios`         | Rentabilidad e ingreso por hora de cada servicio |

`/kpis`, `/top-professionals` y `/servicios` aceptan `from` y `to` (días
`AAAA-MM-DD`, ambos incluidos), siempre juntos y en orden (400 si no). Sin
periodo, los últimos treinta días con hoy incluido.

`/kpis` devuelve `today` (contadores del día) y `periodo` (agregados del rango,
con `dias`, el divisor del promedio diario). Con `comparar=true` añade
`comparado`: las mismas cifras del periodo inmediatamente anterior de igual
número de días. `/retencion` no se acota al periodo: mide toda la vida del
cliente.

### Métricas — `/api/v1/analytics/metrics`

| Método | Ruta                      | Descripción                           |
| ------ | ------------------------- | ------------------------------------- |
| POST   | `/daily/increment`        | Incrementa una métrica diaria         |
| POST   | `/professional/increment` | Incrementa una métrica de profesional |
| GET    | `/`                       | Consulta métricas                     |

Los incrementos son upserts atómicos en SQL (suman, no fijan). `GET /` exige
`from` y `to`, hasta **366 días** (400 si es más largo o está invertido), y
devuelve las filas diarias del negocio y de cada profesional.

### Reportes — `/api/v1/analytics/reports`

| Método | Ruta             | Descripción             |
| ------ | ---------------- | ----------------------- |
| GET    | `/revenue`       | Informe de ingresos     |
| GET    | `/professionals` | Informe por profesional |
| GET    | `/appointments`  | Informe de citas        |

Los tres exigen `from` y `to`. `/professionals` devuelve el identificador del
profesional sin nombre (los nombres son de core: se resuelven con
`GET /core/professionals`); un profesional dado de baja sigue apareciendo.

---

## api-gateway (3000)

| Método | Ruta                      | Roles   | Descripción                                      |
| ------ | ------------------------- | ------- | ------------------------------------------------ |
| GET    | `/health`                 | PÚBLICA | Salud del conjunto, sin desglose                 |
| GET    | `/health/detalle`         | INTERNA | Estado servicio a servicio                       |
| ALL    | `/api/v1/:service/*splat` | —       | Reenvía al microservicio bajo el circuit breaker |

El comodín va **nombrado** (`*splat`) porque Express 5 (path-to-regexp v8) no
admite un `*` suelto; lo cubre `proxy.controller.spec.ts`.

**Rate limiting** en Redis, por ventana de `RATE_LIMIT_WINDOW_SECONDS`, con
presupuestos separados: credenciales (`RATE_LIMIT_AUTH_MAX`), reserva pública
(`RATE_LIMIT_PUBLIC_BOOKING_MAX`), subidas (`RATE_LIMIT_UPLOADS_MAX`) y el resto
(`RATE_LIMIT_GENERAL_MAX`); los valores por defecto están en
`@beautyspot/shared-constants`. Toda respuesta lleva `RateLimit-Limit`,
`RateLimit-Remaining` y `RateLimit-Reset` (segundos que quedan de ventana). El
429 añade `Retry-After` y su mensaje nombra los segundos. Sin Redis, credenciales
y reserva pública responden 503 `RATE_LIMIT_UNAVAILABLE` y el resto pasa sin
contar.

---

## Eventos de RabbitMQ

Además de la API, los servicios se comunican por 29 eventos declarados en
`packages/event-types/src/`, con el patrón `{servicio}.{agregado}.{acción}`.
Quién publica y quién consume cada uno está en
[04-ARQUITECTURA.md](04-ARQUITECTURA.md#71-catalogo-de-eventos).

| Familia         | Eventos                                                                                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth.*`        | `user.registered`, `user.profile-updated`, `registro.duplicado`, `cuenta.bloqueada`, `staff.alta`, `password-reset.requested`, `email-verification.requested`                                     |
| `core.*`        | `business.created`, `business.updated`, `business-hours.updated`, `business-config.updated`, `professional.created`, `professional.updated`, `client.created`, `client.birthday`, `client.merged` |
| `booking.*`     | `appointment.created`, `.confirmed`, `.cancelled`, `.completed`, `.no-showed`, `.rescheduled`, `.reminder-due`                                                                                    |
| `payment.*`     | `payment.registered`, `payment.corrected`, `invoice.generated`, `points.redeemed`, `refund.processed`                                                                                             |
| `marketplace.*` | `review.created`                                                                                                                                                                                  |

auth, booking, core, marketplace y payment publican con **Transactional
Outbox**: el evento se escribe en `outbox_messages` en la misma transacción que
el cambio de negocio y un worker lo publica después.

`booking.appointment.reminder-due` (`RemindersWorker`) y `core.client.birthday`
(`CumpleanosWorker`) salen de un sondeo periódico; cada worker marca en la fila
lo ya emitido, dentro de la transacción del outbox, para no repetirlo con varias
instancias.

Topología de exchanges y colas en [04-ARQUITECTURA.md](04-ARQUITECTURA.md).

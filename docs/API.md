# Referencia de la API — BeautySpot

Referencia completa de la API HTTP de BeautySpot: **51 controladores y 235 rutas**
repartidos en 8 microservicios NestJS, todos accesibles a través del API Gateway.

Este documento se genera a partir de los controladores reales (`services/*/src/**/*.controller.ts`).
Si una ruta no aparece aquí, no existe.

La cuenta es de clases con `@Controller` y de decoradores de método declarados
ahí: el comodín del gateway cuenta como **una** ruta, y el `HealthController`
compartido de `nest-common` no cuenta, porque es una clase que montan siete
servicios. Cada ruta tiene su fila en las tablas de abajo.

## Índice

- [Convenciones](#convenciones)
  - [URL base y enrutado del gateway](#url-base-y-enrutado-del-gateway)
  - [Autenticación](#autenticación)
  - [Roles](#roles)
  - [Multi-tenancy](#multi-tenancy)
  - [Endpoints internos](#endpoints-internos)
  - [Paginación](#paginación)
  - [Formato de error](#formato-de-error)
- [auth-service (3001)](#auth-service-3001)
- [core-service (3002)](#core-service-3002)
- [booking-service (3003)](#booking-service-3003)
- [payment-service (3004)](#payment-service-3004)
- [notification-service (3005)](#notification-service-3005)
- [marketplace-service (3006)](#marketplace-service-3006)
- [analytics-service (3007)](#analytics-service-3007)
- [api-gateway (3000)](#api-gateway-3000)

---

## Convenciones

### URL base y enrutado del gateway

Los clientes **nunca** llaman a los microservicios directamente. Todo pasa por el
API Gateway:

```
http://localhost:3000/api/v1/{servicio}/{ruta}
```

El navegador no llama a esa URL directamente: pide `/api/v1/...` a su propio
origen y el rewrite de `apps/frontend/next.config.js` lo reenvía al gateway que
indique `GATEWAY_URL`. Los componentes de servidor sí usan la URL absoluta
(`apps/frontend/src/lib/api-server.ts`). `NEXT_PUBLIC_API_URL` sigue existiendo
como salida para un despliegue que prefiera el gateway público, y entonces las
peticiones vuelven a ser cross-origin.

`{servicio}` debe ser el **nombre corto**, sin el sufijo `-service`:

| Nombre a usar  | Se enruta a                | Puerto |
| -------------- | -------------------------- | ------ |
| `auth`         | `AUTH_SERVICE_URL`         | 3001   |
| `core`         | `CORE_SERVICE_URL`         | 3002   |
| `booking`      | `BOOKING_SERVICE_URL`      | 3003   |
| `payment`      | `PAYMENT_SERVICE_URL`      | 3004   |
| `notification` | `NOTIFICATION_SERVICE_URL` | 3005   |
| `marketplace`  | `MARKETPLACE_SERVICE_URL`  | 3006   |
| `analytics`    | `ANALYTICS_SERVICE_URL`    | 3007   |

Ejemplo: `GET /api/v1/core/businesses` llega a `http://core:3002/businesses`.

> **⚠️ No uses la forma larga `{servicio}-service`.**
>
> El gateway acepta el nombre con sufijo (`isValidService` lo normaliza quitando
> `-service`), pero al reescribir la ruta añade además un prefijo de módulo:
> `/api/v1/marketplace-service/feed` acaba llamando a `http://marketplace:3006/marketplace/feed`.
> Ningún servicio define `setGlobalPrefix`, así que ese prefijo no existe y la
> petición devuelve **404**. Ver `buildTargetUrl` en
> `services/api-gateway/src/modules/proxy/proxy.controller.ts`.
>
> La forma correcta es siempre la corta: `/api/v1/marketplace/feed`.

El gateway envuelve cada reenvío en un **circuit breaker** por servicio y aplica un
timeout (`PROXY_TIMEOUT_MS`). Traduce los fallos así:

| Situación                          | Respuesta del gateway     |
| ---------------------------------- | ------------------------- |
| El backend responde 5xx            | `502 Bad Gateway`         |
| Se agota el timeout (`AbortError`) | `504 Gateway Timeout`     |
| Fallo de red / servicio caído      | `503 Service Unavailable` |
| Nombre de servicio desconocido     | `404 Not Found`           |

### Autenticación

JWT emitido por `auth-service` y validado en el API Gateway.

```http
Authorization: Bearer <access_token>
```

- **Access token**: `JWT_EXPIRES_IN`, 15 minutos por defecto.
- **Refresh token**: `JWT_REFRESH_EXPIRES_IN`, 7 días por defecto. Se canjea en
  `POST /api/v1/auth/refresh`.
- Las rutas marcadas **PÚBLICA** en las tablas llevan el decorador `@Public()` y no
  requieren token.
- El frontend **no** guarda el token: el gateway lo emite en una cookie httpOnly
  `bs_access`, acompañada de una cookie legible `bs_session` con solo lo no
  sensible (rol, negocio, vencimiento) para hidratar la sesión en el cliente. El
  manejo del `401` se centraliza en `apps/frontend/src/lib/api.ts`, que ante un
  token vencido dispara una única renovación compartida y reintenta.
- Las tres cookies **viven lo que la sesión de refresco**, no lo que el access
  token. Lo que caduca a los 15 minutos es el token, que es lo que el gateway
  valida en cada petición; la cookie solo lo transporta. Igualarlas hacía que el
  navegador la borrara al caducar el token, y entonces el guard del panel no
  veía ni un token vencido: mandaba a login a los 15 minutos con la sesión
  válida durante días.
- Una renovación **rechazada borra las tres cookies**. Mientras la pista de
  sesión siguiera puesta, el guard anunciaría una sesión renovable y devolvería
  al panel a quien acaba de ser rechazado.

Las sesiones se pueden invalidar de forma inmediata en todos los servicios: el
`tokenVersion` del usuario se guarda en auth-service y se cachea en Redis (ver
`docs/04-ARQUITECTURA.md`), así que un `logout` o un cambio de contraseña
invalida los tokens ya emitidos sin esperar a que expiren.

### Roles

Seis roles del sistema, comprobados con el decorador `@Roles(...)` y `RolesGuard`:

| Rol            | Alcance                             |
| -------------- | ----------------------------------- |
| `SUPER_ADMIN`  | Toda la plataforma                  |
| `OWNER`        | Su negocio, incluida la facturación |
| `ADMIN`        | Su negocio, sin facturación         |
| `PROFESSIONAL` | Su agenda y su perfil               |
| `RECEPTIONIST` | Citas, pagos y clientes             |
| `CLIENT`       | Marketplace y sus propias citas     |

En las tablas, la columna **Roles** indica quién puede llamar a la ruta. Cuando el
decorador está a nivel de clase, aplica a todas las rutas de ese controlador.
Ver [08-ROLES-PERMISOS.md](08-ROLES-PERMISOS.md) para la matriz completa.

### Multi-tenancy

Multi-tenancy **lógica**: las tablas de negocio llevan una columna `businessId`
(ADR-002). El aislamiento no lo pide el cliente, lo inyecta el gateway:

- El gateway lee el `businessId` (o el primero de `businessIds`) del JWT y lo
  reenvía al backend en la cabecera **`x-business-id`**.
- Un cliente **no puede** falsificar el tenant: la cabecera se construye a partir
  del token, no de la petición entrante.
- Resolución por subdominio: `{slug}.beautyspot.co` se resuelve contra
  `GET /internal/businesses/resolve?slug=...` del core-service.

### Endpoints internos

Las rutas bajo `internal/*` son de **servicio a servicio** y no están pensadas para
clientes finales. Van protegidas por `InternalSecretGuard`, que exige la cabecera:

```http
x-internal-secret: <INTERNAL_API_SECRET>
```

Aparecen en este documento porque forman parte del contrato entre servicios, pero
no deben exponerse públicamente en el gateway.

### Paginación

Las rutas de listado aceptan `?page=` y `?limit=` y responden con la forma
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

**Es el único sobre paginado que existe.** Un listado o responde así, o responde
con el arreglo a secas; no hay una tercera forma. Los catálogos que el tamaño del
negocio ya acota —servicios, profesionales, sedes, horarios, campos de ficha—
devuelven el arreglo directamente y no aceptan `?page=`.

Del lado del navegador eso se traduce en dos herramientas de `lib/swr.ts`:
`paginatedSchema(item)` para lo paginado y `z.array(item)` para lo demás. Elegir
la que no toca no rompe la pantalla: Zod rechaza, el hook devuelve `undefined` y
el listado se pinta **vacío**, indistinguible de "no hay nada".

### Formato de error

Todos los servicios normalizan los errores con `HttpExceptionFilter`
(`packages/nest-common`):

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

Códigos estables:

| HTTP | `error.code`          | Cuándo                                            |
| ---- | --------------------- | ------------------------------------------------- |
| 400  | `VALIDATION_ERROR`    | Falla la validación del DTO (`ValidationPipe`)    |
| 401  | `AUTH_UNAUTHORIZED`   | Sin token, token inválido o expirado              |
| 403  | `AUTH_FORBIDDEN`      | Autenticado pero sin el rol necesario             |
| 404  | `NOT_FOUND`           | El recurso no existe                              |
| 409  | `CONFLICT`            | Choca con algo que ya existe o con otra escritura |
| 429  | `RATE_LIMIT_EXCEEDED` | Pasa del presupuesto de peticiones                |
| 500  | `INTERNAL_ERROR`      | Fallo no controlado (solo los 5xx se loguean)     |
| 503  | `INTERNAL_ERROR`      | Otro servicio no responde, o el circuito abierto  |

Un 409 puede llevar `EDICION_SIMULTANEA` en vez de `CONFLICT`: es el de guardar
sobre una fila que cambió mientras se editaba, y lo emiten servicios, clientes y
el perfil del escaparate.

Sólo los errores 5xx se escriben en el log del servidor.

---

## auth-service (3001)

Autenticación, usuarios, personal y membresías. Base de datos `beautyspot_auth`.

### Autenticación — `/api/v1/auth`

| Método | Ruta                      | Roles       | Descripción                                    |
| ------ | ------------------------- | ----------- | ---------------------------------------------- |
| POST   | `/register`               | PÚBLICA     | Registra la cuenta de quien reserva            |
| POST   | `/login`                  | PÚBLICA     | Devuelve access y refresh token                |
| POST   | `/refresh`                | PÚBLICA     | Canjea el refresh token por uno nuevo          |
| POST   | `/forgot-password`        | PÚBLICA     | Dispara el correo de recuperación              |
| POST   | `/reset-password`         | PÚBLICA     | Fija la contraseña con el token del correo     |
| POST   | `/reset-password/validez` | PÚBLICA     | Dice si el token sigue sirviendo, sin gastarlo |
| POST   | `/change-password`        | Autenticado | Cambia la contraseña conociendo la actual      |
| POST   | `/logout`                 | Autenticado | Invalida la sesión (sube `tokenVersion`)       |
| POST   | `/verify-email`           | PÚBLICA     | Confirma el correo y fija la contraseña        |
| POST   | `/verify-email/validez`   | PÚBLICA     | Dice si el token sigue sirviendo, sin gastarlo |
| POST   | `/resend-verification`    | PÚBLICA     | Reenvía el enlace de confirmación              |
| GET    | `/me`                     | Autenticado | Usuario del token                              |

`/register` responde `201` con `{ message }` **exista o no ya una cuenta con ese
correo**: distinguir los dos casos delataría qué correos están registrados. Si
ya existe no se crea nada y se le avisa por correo a su dueño, con el enlace
para recuperar la contraseña. Tampoco devuelve el usuario creado: la cuenta no
entra hasta confirmar el correo. Además de `email`, `password` y `name` acepta
`phone` y `birthDate` (`YYYY-MM-DD`), ambos opcionales: la fecha de nacimiento
es para felicitar al cliente, y se rechaza un día que no existe, futuro o de
hace más de 120 años.

`/verify-email` recibe `{ token, password }`: la contraseña con la que se entra
es la que se elige al confirmar, no la del alta.
Gastar el token anula los demás enlaces pendientes de la cuenta.

`/login` cuenta los fallos por cuenta e IP (la de `x-client-ip`, que pone el
gateway): a los 5 se bloquea esa IP, y la cuenta entera a los 50. Cada bloqueo
avisa al titular por correo, y `/reset-password` los levanta todos.

### Usuarios y personal — `/api/v1/auth/users`

| Método | Ruta                  | Roles                     | Descripción                                                   |
| ------ | --------------------- | ------------------------- | ------------------------------------------------------------- |
| GET    | `/me`                 | Autenticado               | Perfil propio                                                 |
| PATCH  | `/me`                 | Autenticado               | Actualiza el perfil propio                                    |
| GET    | `/memberships`        | Autenticado               | Membresías del usuario                                        |
| GET    | `/business`           | OWNER, ADMIN, SUPER_ADMIN | Lista el personal del negocio                                 |
| GET    | `/:id/staff`          | OWNER, ADMIN, SUPER_ADMIN | Detalle de un miembro                                         |
| POST   | `/staff`              | OWNER, ADMIN, SUPER_ADMIN | Crea un miembro del personal, sin contraseña (ver abajo)      |
| PATCH  | `/:id/staff`          | OWNER, ADMIN, SUPER_ADMIN | Actualiza un miembro                                          |
| POST   | `/:id/reset-password` | OWNER, ADMIN, SUPER_ADMIN | Envía al miembro un enlace para que restablezca su contraseña |
| PATCH  | `/:id/status`         | OWNER, ADMIN, SUPER_ADMIN | Activa o desactiva un miembro                                 |

`POST /staff` no recibe contraseña. La cuenta nace sin una con la que se pueda
entrar y con el correo sin confirmar, y a la persona le llega un enlace (72 h)
para elegirla; usarlo, como cualquier enlace de `/reset-password`, también
confirma el correo.

`POST /:id/reset-password` no recibe cuerpo: el admin no fija la contraseña, solo
dispara el correo de recuperación al titular (el mismo flujo que «olvidé mi
contraseña»), que es quien la cambia. No se puede sobre el OWNER ni sobre una
membresía inactiva. `PATCH /:id/staff` protege igual al OWNER, y al cambiar el
correo de un miembro lo deja sin verificar, cierra sus sesiones y le manda la
verificación a la dirección nueva.

La cuenta es global y la membresía es del negocio. Por eso `PATCH /:id/staff`
responde **403** si el miembro es dueño de algún negocio o tiene otra membresía
activa: lo que se editaría es suyo en todos, y solo él lo cambia desde `/me`.
`PATCH /:id/status` activa o desactiva **la membresía**, no la cuenta;
desactivar cierra además sus sesiones. El listado de `/business` da `active`
como el estado en este negocio. Los correos se normalizan (minúsculas y sin
espacios) en el alta, el login y la recuperación.

`PATCH /me` acepta `name`, `phone`, `avatar` y `birthDate` (`null` la quita),
validados como en el registro. Publica `auth.user.profile-updated` con el nombre,
el teléfono y la fecha de nacimiento actuales, y core los copia a todas las
fichas de esa cuenta: es el perfil del cliente el que manda sobre sus datos.
Una ficha cuyo teléfono chocaría con otra del mismo negocio conserva el suyo, y
la que cambia de fecha vuelve a poder recibir la felicitación de ese año.

### Membresías — `/api/v1/auth/memberships`

| Método | Ruta                    | Roles                     | Descripción                                      |
| ------ | ----------------------- | ------------------------- | ------------------------------------------------ |
| POST   | `/`                     | OWNER, ADMIN, SUPER_ADMIN | Invita a un usuario (queda pendiente de aceptar) |
| POST   | `/:id/accept`           | Autenticado               | El invitado acepta su membresía                  |
| PATCH  | `/:id/role`             | OWNER, SUPER_ADMIN        | Cambia el rol de la membresía                    |
| DELETE | `/:id`                  | OWNER, SUPER_ADMIN        | Desactiva la membresía                           |
| GET    | `/business/:businessId` | OWNER, ADMIN, SUPER_ADMIN | Membresías del negocio activo (solo aceptadas)   |

`POST /` crea la membresía **pendiente** (`acceptedAt: null`): no concede acceso
ni aparece en el token del invitado hasta que él mismo la acepta con
`POST /:id/accept` (solo puede aceptarla el propio usuario). Un ADMIN no puede
conceder el rol OWNER: solo el OWNER o el SUPER_ADMIN. El auto-alta del dueño al
registrar su negocio (vía interna) nace ya aceptado. Invitar a quien fue dado de
baja reactiva su membresía con el rol nuevo, otra vez pendiente; si ya es
miembro activo responde **403**, y si otra invitación simultánea gana, **409**.

`GET /business/:businessId` solo responde para el negocio activo del token (o
para SUPER_ADMIN); para otro negocio responde **403**.

### Internos

| Método | Ruta                                         | Descripción                                                 |
| ------ | -------------------------------------------- | ----------------------------------------------------------- |
| POST   | `/internal/memberships`                      | Asegura la membresía; valida el DTO y rechaza `SUPER_ADMIN` |
| GET    | `/internal/memberships/business/:businessId` | Quién trabaja en el negocio y con qué rol                   |
| GET    | `/internal/users/:id/token-version`          | Versión de token vigente, para validar sesiones             |
| GET    | `/internal/users/:id/contacto`               | Correo, nombre y fecha de nacimiento de la cuenta           |

`POST /internal/memberships` acepta `invitedBy`, que por defecto es el propio
`userId`. El rol va contra la misma lista asignable que las rutas con sesión, así
que un `role: SUPER_ADMIN` por la vía interna responde **400**: el secreto
interno dice de dónde viene la petición, no qué puede conceder.

Es idempotente: si el usuario ya es miembro activo del negocio devuelve esa
membresía. Core la pide para el dueño **después** de confirmar el alta del
negocio, y auth la asegura otra vez al consumir `core.business.created`, que
viaja con `ownerId`: si la llamada falla, el evento la crea.

---

## core-service (3002)

Negocios, sucursales, profesionales, servicios, clientes e imágenes. Base de datos
`beautyspot_core`. Es el servicio más grande: 12 entidades y 19 controladores.

### Negocios — `/api/v1/core/businesses`

Roles a nivel de clase: **OWNER, ADMIN, SUPER_ADMIN**.

| Método | Ruta          | Descripción                                                                                         |
| ------ | ------------- | --------------------------------------------------------------------------------------------------- |
| POST   | `/`           | Crea un negocio — **añade CLIENT**: quien se registra como cliente puede darse de alta como negocio |
| GET    | `/`           | Lista negocios (paginado)                                                                           |
| GET    | `/slug/:slug` | Busca por slug                                                                                      |
| GET    | `/:id`        | Detalle                                                                                             |
| PATCH  | `/:id`        | Actualiza; el campo `active` solo lo cambian OWNER y SUPER_ADMIN (403 a un ADMIN)                   |
| DELETE | `/:id`        | Desactiva (borrado lógico) — **solo OWNER, SUPER_ADMIN**                                            |

`POST /` **siembra el negocio según su `businessType`**: los servicios típicos
de su sector con duración y precio orientativos, las categorías de servicio y de
profesional, y un horario de apertura. Va en la misma transacción que el negocio
—o nace entero o no nace— y nada queda marcado como sembrado: se edita y se borra
como lo escrito a mano. `sembrar: false` en el cuerpo lo deja en blanco, y un
tipo sin plantilla no siembra nada sin que el alta falle. Lo que **no** crea es
una sucursal: un negocio nace sin ninguna.

### Sucursales — `/api/v1/core/branches`

Roles a nivel de clase: **OWNER, ADMIN, SUPER_ADMIN**.

| Método | Ruta   | Descripción      |
| ------ | ------ | ---------------- |
| POST   | `/`    | Crea sucursal    |
| GET    | `/`    | Lista sucursales |
| GET    | `/:id` | Detalle          |
| PATCH  | `/:id` | Actualiza        |
| DELETE | `/:id` | Desactiva        |

Un negocio no nace con sucursal, así que mientras no se cree ninguna sus citas
no tienen sede. En cuanto hay más de una pasa a importar de verdad: la reserva
pública pregunta a cuál va el cliente, acota el equipo y las franjas a esa sede,
y la guarda en la cita (ver `POST /booking/public/appointments`). La ficha
pública las lista todas con su dirección.

### Horarios — `/api/v1/core/business-hours`

Roles a nivel de clase: **OWNER, ADMIN**.

| Método | Ruta              | Descripción                                             |
| ------ | ----------------- | ------------------------------------------------------- |
| GET    | `/`               | Horario semanal del negocio (+ **RECEPTIONIST**)        |
| PUT    | `/`               | Reemplaza el horario completo (upsert)                  |
| PATCH  | `/:id`            | Actualiza un tramo                                      |
| GET    | `/especiales`     | Días especiales declarados, del más próximo             |
| POST   | `/especiales`     | Declara un festivo, unas vacaciones o un horario propio |
| DELETE | `/especiales/:id` | Retira un día especial                                  |

La lectura del horario semanal admite además a **RECEPTIONIST**: la agenda marca
como cerrados los días sin horario y es recepción quien responde al teléfono.
Cambiarlo sigue siendo cosa de dueño y administrador.

Un **día especial** es un rango de fechas con motivo que manda sobre el horario
de la semana: `closed: true` cierra el negocio esos días, y con `closed: false`
más `openTime`/`closeTime` abre con horario propio. La agenda deja de ofrecer
huecos en los días cerrados, también en la reserva pública del marketplace.

### Ajustes del negocio — `/api/v1/core/business-config`

Roles a nivel de clase: **OWNER, ADMIN**. Ajustes sin columnas propias, guardados
por clave en `business_config`.

| Método | Ruta            | Descripción                                            |
| ------ | --------------- | ------------------------------------------------------ |
| GET    | `/facturacion`  | Datos fiscales con los que se emiten las facturas      |
| PATCH  | `/facturacion`  | Actualiza los datos fiscales — solo **OWNER**          |
| GET    | `/reservas`     | Reglas de reserva y cancelación                        |
| PATCH  | `/reservas`     | Actualiza las reglas de reserva                        |
| GET    | `/fidelizacion` | Niveles del programa; los de por defecto si no los hay |
| PATCH  | `/fidelizacion` | Reemplaza la escala de niveles                         |

### Profesionales — `/api/v1/core/professionals`

Roles a nivel de clase: **OWNER, ADMIN, SUPER_ADMIN**.

| Método | Ruta                       | Descripción                                |
| ------ | -------------------------- | ------------------------------------------ |
| POST   | `/`                        | Crea profesional                           |
| GET    | `/`                        | Lista profesionales                        |
| GET    | `/:id`                     | Detalle                                    |
| PATCH  | `/:id`                     | Actualiza; admite `updatedAt` para cotejar |
| DELETE | `/:id`                     | Elimina                                    |
| POST   | `/:id/services`            | Asigna un servicio o cambia su tarifa      |
| GET    | `/:id/services`            | Servicios que presta                       |
| DELETE | `/:id/services/:serviceId` | Quita un servicio                          |
| PATCH  | `/:id/link-user`           | Vincula una cuenta de usuario              |
| PATCH  | `/:id/unlink-user`         | Desvincula la cuenta                       |

El `PATCH /:id` admite `updatedAt`, la versión con la que se abrió el
formulario: si la ficha cambió después, responde **409** con código
`EDICION_SIMULTANEA` en vez de pisar lo que otra persona guardó.

`POST /:id/services` es idempotente: sobre un servicio ya asignado cambia su
tarifa en vez de fallar contra el único (profesional, servicio). `customPrice` y
`customDuration` son opcionales y **se vacían al omitirlos**, que es como se dice
que ese profesional cobra y dura lo del catálogo. La agenda y el escaparate leen
esa tarifa por `/internal/services/resolve` y por
`/public/businesses/:id/services?professionalId=`.

### Servicios — `/api/v1/core/services`

Roles a nivel de clase: **OWNER, ADMIN**.

| Método | Ruta   | Roles                                    | Descripción     |
| ------ | ------ | ---------------------------------------- | --------------- |
| POST   | `/`    | OWNER, ADMIN                             | Crea servicio   |
| GET    | `/`    | OWNER, ADMIN, PROFESSIONAL, RECEPTIONIST | Lista servicios |
| GET    | `/:id` | OWNER, ADMIN                             | Detalle         |
| PATCH  | `/:id` | OWNER, ADMIN                             | Actualiza       |
| DELETE | `/:id` | OWNER, ADMIN                             | Elimina         |

El `PATCH` admite `updatedAt`, que no es un campo del servicio: es la versión
con la que se cargó. Si viene y el servicio ya cambió, la escritura se rechaza
con **409** y código `EDICION_SIMULTANEA` en vez de pisar lo que otra persona
acabe de guardar. Sin él se escribe sin cotejar, como siempre.

### Categorías de servicio — `/api/v1/core/service-categories`

| Método | Ruta          | Roles                                                 |
| ------ | ------------- | ----------------------------------------------------- |
| POST   | `/`           | OWNER, ADMIN, SUPER_ADMIN                             |
| GET    | `/`           | OWNER, ADMIN, SUPER_ADMIN, PROFESSIONAL, RECEPTIONIST |
| GET    | `/:id`        | OWNER, ADMIN, SUPER_ADMIN, PROFESSIONAL, RECEPTIONIST |
| PATCH  | `/:id`        | OWNER, ADMIN, SUPER_ADMIN                             |
| DELETE | `/:id`        | OWNER, ADMIN, SUPER_ADMIN                             |
| PATCH  | `/:id/toggle` | OWNER, ADMIN, SUPER_ADMIN — activa/desactiva          |
| POST   | `/reorder`    | OWNER, ADMIN, SUPER_ADMIN — reordena                  |

### Categorías de profesional — `/api/v1/core/categories`

| Método | Ruta                       | Roles                                                 |
| ------ | -------------------------- | ----------------------------------------------------- |
| POST   | `/`                        | OWNER, ADMIN, SUPER_ADMIN                             |
| GET    | `/`                        | OWNER, ADMIN, SUPER_ADMIN, PROFESSIONAL, RECEPTIONIST |
| GET    | `/:id`                     | OWNER, ADMIN, SUPER_ADMIN                             |
| PATCH  | `/:id`                     | OWNER, ADMIN, SUPER_ADMIN                             |
| DELETE | `/:id`                     | OWNER, ADMIN, SUPER_ADMIN                             |
| PATCH  | `/:id/toggle`              | OWNER, ADMIN, SUPER_ADMIN                             |
| PATCH  | `/:id/professionals-count` | OWNER, ADMIN, SUPER_ADMIN                             |
| POST   | `/reorder`                 | OWNER, ADMIN, SUPER_ADMIN                             |

### Clientes — `/api/v1/core/clients`

| Método | Ruta             | Roles                                    | Descripción                                      |
| ------ | ---------------- | ---------------------------------------- | ------------------------------------------------ |
| POST   | `/`              | OWNER, ADMIN, RECEPTIONIST               | Registra un cliente                              |
| GET    | `/`              | OWNER, ADMIN, RECEPTIONIST, PROFESSIONAL | Lista con búsqueda y paginación                  |
| GET    | `/names?ids=`    | OWNER, ADMIN, RECEPTIONIST, PROFESSIONAL | Nombre de los clientes pedidos, por lista de ids |
| GET    | `/me`            | CLIENT                                   | Su ficha, con el nivel de fidelidad resuelto     |
| PATCH  | `/me`            | CLIENT                                   | Sus datos personales; 404 si reservó de invitado |
| GET    | `/:id`           | OWNER, ADMIN, RECEPTIONIST               | Detalle                                          |
| PATCH  | `/:id`           | OWNER, ADMIN, RECEPTIONIST               | Actualiza; admite `updatedAt` para cotejar       |
| POST   | `/:id/merge`     | OWNER, ADMIN                             | Fusiona otra ficha del mismo cliente en esta     |
| POST   | `/:id/anonymize` | OWNER, ADMIN                             | Derecho de supresión; conserva citas y facturas  |

**Guardar sobre una ficha que cambió avisa.** El `PATCH /:id` admite
`updatedAt`, que no es un campo de la ficha sino la versión con la que se cargó.
Si viene y la ficha ya cambió, se responde **409** con código
`EDICION_SIMULTANEA` —distinto del 409 del contacto repetido— en vez de dejar
que la última escritura gane en silencio. Sin él se escribe sin cotejar.

**Fusionar es definitivo.** `POST /:id/merge` recibe `{ absorbidoId }` y deja la
ficha de la ruta con todo: suma los puntos, rellena lo que tenga vacío, combina
la ficha configurable sin pisar lo que ya había y hereda como **alias** el
teléfono y el correo de la absorbida, de modo que una reserva futura hecha con
el contacto viejo cae en la ficha buena. La absorbida no se borra —el historial
la referencia— sino que queda marcada (`merged_into_id`) y fuera de la cartera.
Se rechaza si alguna está anonimizada, si ya se fusionó, o si **cada una está
vinculada a una cuenta de usuario distinta**: pueden ser dos personas, y
fusionarlas dejaría a alguien viendo en su portal las citas de otro.

Lo que cuelga de la absorbida en los demás servicios lo reasigna cada uno al
consumir `core.client.merged`: las citas (booking), los cobros y las facturas
(payment) y el historial agregado (analytics, que además **suma** las dos filas
porque tiene una por cliente y negocio). Las reseñas no se tocan: van ligadas a
la cuenta de usuario que las escribió, no a la ficha.

`GET /me` devuelve además `nivel` y `siguienteNivel`, resueltos en el servidor
contra la escala de `business-config/fidelizacion`, que el cliente no puede leer.

`GET /` devuelve cosas distintas según quién pregunte. Quien gestiona el negocio
ve la cartera entera; un **PROFESSIONAL** ve solo los clientes que ha atendido, y
de cada uno solo `id` y `name` — el contacto, el documento, las notas y la ficha
son datos personales del negocio, no de quien atiende (Ley 1581 de 2012). Su
búsqueda se limita al nombre: admitir correo o teléfono convertiría el listado en
un oráculo para comprobar si un contacto es cliente. La lista de fichas atendidas
se la sirve booking (`/internal/appointments/professional/:id/client-ids`), así
que si booking no responde el listado falla en vez de ampliarse.

`GET /names` existe porque la agenda necesita el nombre de **los clientes que hay
en pantalla**, no la cartera entera: esta última llega paginada y dejaba sin
nombre a todo el que no cayera en la primera página. Devuelve solo `id` y `name`,
y corta en 200 identificadores por consulta.

### Campos de ficha — `/api/v1/core/client-fields`

Campos que cada negocio añade a la ficha de sus clientes. Definirlos es de quien
manda; leerlos, de todo el que atiende, que es quien los rellena.

| Método | Ruta   | Roles                                    | Descripción                           |
| ------ | ------ | ---------------------------------------- | ------------------------------------- |
| POST   | `/`    | OWNER, ADMIN                             | Define un campo                       |
| GET    | `/`    | OWNER, ADMIN, RECEPTIONIST, PROFESSIONAL | Lista; `?activos=false` incluye bajas |
| PATCH  | `/:id` | OWNER, ADMIN                             | Actualiza                             |
| DELETE | `/:id` | OWNER, ADMIN                             | Da de baja; los valores se conservan  |

### Imágenes — `/api/v1/core/images`

Las imágenes del negocio (logo, portada, galería, historia y foto de cada
profesional) se suben como archivo; ningún formulario acepta una URL externa.

| Método | Ruta | Roles                     | Descripción                                         |
| ------ | ---- | ------------------------- | --------------------------------------------------- |
| POST   | `/`  | OWNER, ADMIN, SUPER_ADMIN | Sube una imagen (multipart: `archivo`, `proposito`) |

`proposito` es `logo`, `portada`, `galeria`, `historia` o `profesional`. El
archivo, de hasta 5 MB, tiene que ser JPEG, PNG o WebP **por su contenido**, no
por el tipo que declara. Se gira según la cámara, se reduce al tamaño de su uso
(512 px el logo y la foto, 1200 la historia, 1600 la galería, 1920 la portada),
se le quitan los metadatos —GPS incluido— y se guarda como WebP con un nombre
nuevo. La respuesta es `{ url, ancho, alto }` con la URL `/media/negocios/…`
que el formulario guarda después con su PATCH: subir no cambia ningún dato. Se
leen sin sesión por `/api/v1/core/public/images/…`.

Al guardar, el servicio acepta solo imágenes subidas por ese mismo negocio (400
si es una URL externa, 403 si es de otro negocio), salvo que sea la que ya
estaba guardada. La imagen que se reemplaza o se quita se borra del almacén.

El gateway reenvía la subida en streaming, corta con 413 lo que declare más de
6 MB y la cuenta en un presupuesto de subidas propio. La lectura responde con
caché inmutable de un año: cada archivo tiene nombre propio y no cambia.

### Públicas — `/api/v1/core/public`

Controlador `@Public()`: sin token. Alimenta el marketplace y la reserva pública.

| Método | Ruta                                            | Descripción                                                          |
| ------ | ----------------------------------------------- | -------------------------------------------------------------------- |
| GET    | `/businesses`                                   | Negocios publicados                                                  |
| GET    | `/images/negocios/:negocio/:proposito/:archivo` | Imagen subida por un negocio, servida en el frontend como `/media/…` |
| GET    | `/businesses/slug/:slug`                        | Negocio por slug                                                     |
| GET    | `/businesses/:id/services`                      | Servicios del negocio                                                |
| GET    | `/businesses/:id/professionals`                 | Profesionales del negocio                                            |
| GET    | `/businesses/:id/branches`                      | Sedes activas del negocio                                            |
| GET    | `/businesses/:id/horarios`                      | Jornadas activas por día                                             |

`/businesses/:id/horarios` devuelve las jornadas activas (`dayOfWeek`,
`openTime`, `closeTime`) sin exigir token: el asistente de reserva las usa para
proponer el primer día abierto y para no ofrecer un domingo cerrado como si
fuera a tener huecos.

`/businesses/:id/branches` es lo que permite a quien reserva saber **a qué local
va**: devuelve nombre, dirección, ciudad y teléfono de cada sede activa. Con una
sola sede el asistente no pregunta; con varias, elegirla es obligatorio.

`/businesses/:id/professionals` admite `?branchId=` y entonces devuelve solo a
quien atiende en esa sede. Ofrecer al resto sería ofrecer citas a las que el
cliente no puede llegar.

`/businesses/:id/services` admite `?professionalId=`, y entonces devuelve el
**precio y la duración de ese profesional**, que son los que la agenda aplicará
al reservar. Sin él, los del catálogo, marcando con `precioVariable` los
servicios que algún profesional cobra o dura distinto: hasta que hay profesional
elegido, el precio del catálogo es un «desde» y no una promesa. Un
`professionalId` de otro negocio responde 400.

### Internos

| Método | Ruta                                      | Descripción                                                                                                                                       |
| ------ | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/internal/businesses/:id/imagenes`       | Logo y portada del negocio, que el escaparate copia al darse de alta                                                                              |
| POST   | `/internal/images/descartar`              | Borra del almacén imágenes que otro servicio dejó sin uso; solo las de ese negocio                                                                |
| GET    | `/internal/businesses/resolve`            | Resuelve negocio por slug (lo usa el gateway)                                                                                                     |
| POST   | `/internal/businesses`                    | Crea negocio a petición de otro servicio                                                                                                          |
| POST   | `/internal/businesses/names`              | Nombres de varios negocios, para etiquetar listas                                                                                                 |
| POST   | `/internal/clients/find-or-create`        | Busca o crea la ficha de quien reserva; con sesión identifica por el token, no por el contacto del cuerpo; 409 si el contacto ya es de otra ficha |
| GET    | `/internal/clients/:id/puntos`            | Puntos disponibles, para quien vaya a canjearlos                                                                                                  |
| POST   | `/internal/clients/:id/puntos/reservar`   | Descuenta los puntos para un intento de cobro (`solicitudId`) si alcanzan; repetir el mismo intento no descuenta de nuevo; 409 si no alcanzan     |
| POST   | `/internal/clients/:id/puntos/devolver`   | Devuelve los puntos del intento (`solicitudId`) si siguen reservados; uno confirmado o ya devuelto no se toca                                     |
| GET    | `/internal/clients/by-user/:userId`       | Fichas del usuario, una por negocio donde reservó                                                                                                 |
| GET    | `/internal/clients/search`                | Ids que casan con un texto (búsqueda de citas); con `soloNombre=true` no mira correo ni teléfono                                                  |
| GET    | `/internal/clients/names`                 | Nombre de los clientes pedidos, acotado al negocio                                                                                                |
| GET    | `/internal/profiles/resolve`              | Resuelve perfiles; cliente y profesional exigen `businessId` y se buscan dentro de él (400 sin él)                                                |
| GET    | `/internal/profiles/professional-by-user` | Perfil profesional activo del usuario en el negocio, o `null`                                                                                     |
| GET    | `/internal/branches`                      | Sedes activas del negocio                                                                                                                         |
| GET    | `/internal/branches/:id/professionals`    | Quién atiende en una sede, acotado al negocio; booking lo usa para no asignar a alguien del otro local                                            |
| GET    | `/internal/business-hours`                | Horario semanal de apertura                                                                                                                       |
| GET    | `/internal/business-hours/dia`            | Apertura de una fecha, ya resuelta contra los días especiales; lo consume la agenda                                                               |
| POST   | `/internal/services/resolve`              | Precio y duración reales de los servicios de una cita                                                                                             |

**Qué identifica a quien reserva.** `find-or-create` recibe `userId` y
`userEmail`, y el correo solo identifica si viaja junto al usuario: es el que el
token acredita, no el que se escribe en el formulario. Primero busca la ficha del
usuario, y si no tiene, la que lleve ese correo acreditado. `email` y `phone` del
cuerpo dicen cómo avisar y nada más; sin `userId` —reserva de invitado— son lo
único que hay y la ficha se busca por ellos. El **409** por contacto ya
registrado sale sin decir de quién es la ficha que estorba: quien reserva solo
necesita saber que ese contacto no le sirve.

Con `userId`, la ficha que nace o la que se vincula sin fecha de nacimiento toma
la de la cuenta (`GET /internal/users/:id/contacto` de auth). Si auth no
responde, la reserva sigue sin ella.

---

## booking-service (3003)

Citas, disponibilidad y bloqueos. Base de datos `beautyspot_booking`. Implementa el
patrón **Outbox** para publicar eventos de forma fiable.

### Citas — `/api/v1/booking/appointments`

| Método | Ruta                  | Roles                                    | Descripción                              |
| ------ | --------------------- | ---------------------------------------- | ---------------------------------------- |
| POST   | `/`                   | OWNER, ADMIN, RECEPTIONIST               | Crea cita                                |
| POST   | `/walk-in`            | OWNER, ADMIN, RECEPTIONIST               | Registra un walk-in                      |
| GET    | `/`                   | OWNER, ADMIN, RECEPTIONIST, PROFESSIONAL | Lista citas (paginado)                   |
| GET    | `/resumen-por-estado` | OWNER, ADMIN, RECEPTIONIST, PROFESSIONAL | Citas por estado y `VENCIDAS`            |
| GET    | `/availability`       | Autenticado                              | Huecos disponibles                       |
| GET    | `/:id`                | OWNER, ADMIN, RECEPTIONIST, PROFESSIONAL | Detalle                                  |
| POST   | `/:id/confirm`        | OWNER, ADMIN, PROFESSIONAL, RECEPTIONIST | `PENDING` → `CONFIRMED`, solo si no pasó |
| POST   | `/:id/start`          | OWNER, ADMIN, PROFESSIONAL               | Marca en curso                           |
| POST   | `/:id/complete`       | OWNER, ADMIN, PROFESSIONAL, RECEPTIONIST | Completa y suma fidelidad                |
| POST   | `/:id/cancel`         | OWNER, ADMIN, RECEPTIONIST               | Cancela con motivo                       |
| POST   | `/:id/no-show`        | OWNER, ADMIN, PROFESSIONAL, RECEPTIONIST | Marca no presentado                      |
| PATCH  | `/:id/reschedule`     | OWNER, ADMIN, RECEPTIONIST               | Reprograma                               |

`GET /availability` acepta `professionalId` —la agenda de uno— o `businessId`
—la unión de todo el equipo—. Con `businessId` admite además `branchId`, que
acota esas franjas al equipo de esa sede: sin acotar, el escaparate ofrecería un
hueco del otro local y el cliente elegiría una hora a la que no puede llegar.

Un **walk-in** es quien entró sin cita, ya se atendió y se anota después. No es
una reserva: no lleva fecha —la pone el servicio, que solo admite el día en curso
del negocio—, exige una hora **ya pasada**, y no pasa por la disponibilidad ni
por el control de solapes, porque el hueco no se está pidiendo, ya se ocupó.
Nace `COMPLETED`, con sus puntos de fidelidad, y publica los eventos de cita
creada **y** atendida, que es lo que hace que las métricas por profesional y por
servicio cuenten lo que se atiende sin cita.

Una cita cuya hora ya pasó no se confirma: confirmar describe lo que iba a
ocurrir, y lo que queda por decir es si se atendió o si no se presentó. Por eso
`/:id/complete` admite también `PENDING` —la vencida sin confirmar que sí se
atendió— y el listado acepta `?vencidas=true`, que devuelve las pendientes y
confirmadas cuya hora pasó. `resumen-por-estado` las cuenta bajo la clave
`VENCIDAS`, que no es un estado de la cita sino el cruce de esos dos.

Un PROFESSIONAL ve la agenda entera, pero solo **opera sus citas**: confirmar,
empezar, completar y marcar no presentado responden **403** si la cita la atiende
otro y él no tiene ninguna de sus líneas. Tampoco busca por el contacto del
cliente: su `search`, en el listado y en el resumen, mira solo el nombre.

`search` resuelve el cliente en core: si core no responde, el listado y el
resumen con `search` responden **503** en vez de buscar solo por el servicio.
Sin `search` no dependen de core.

Crear una cita o un walk-in exige que `clientId` sea una ficha del negocio
(400 si no).

Cada cambio de estado (confirmar, empezar, completar, cancelar, no presentado,
reagendar) se escribe condicionado al estado que tenía la cita. Si otra petición
la cambió mientras tanto —un doble clic, completar y cancelar a la vez— responde
**409** y no emite su evento.

Solo se cancela lo que sigue vivo: `PENDING`, `CONFIRMED` o `IN_PROGRESS`. Una
cita atendida, ya cancelada o marcada como **no presentado** responde 400 —el
no-show es el registro que sostiene la política de plantones, y cancelarla
después lo borraba del informe sin deshacer el contador de la ficha—.

Las rutas `/mine/*` son las del portal del cliente: el destinatario sale del
token y no del negocio, así que llevan `@SkipBusinessScope()`. A diferencia de
las del panel, respetan la antelación mínima de cancelación del negocio.

| Método | Ruta                   | Roles  | Descripción                 |
| ------ | ---------------------- | ------ | --------------------------- |
| POST   | `/mine`                | CLIENT | Reserva desde el escaparate |
| GET    | `/mine`                | CLIENT | Sus citas                   |
| GET    | `/mine/:id`            | CLIENT | Detalle de una cita suya    |
| POST   | `/mine/:id/cancel`     | CLIENT | Cancela una cita suya       |
| PATCH  | `/mine/:id/reschedule` | CLIENT | Reagenda una cita suya      |

`POST /mine` es la reserva del escaparate hecha **con la sesión iniciada**, y es
la que liga la ficha del negocio a la cuenta de quien reserva. De ese vínculo
cuelga el resto del portal: sin él la ficha queda con `user_id` a NULL, _Mis
Citas_ y _Mis Facturas_ salen vacías y **no se puede reseñar**, porque una
reseña exige una cita del propio usuario. El cuerpo es el mismo de la reserva
pública, pero **el usuario sale del token y nunca del cuerpo**: enviar un
`userId` se rechaza, igual que en la ruta pública, porque aceptarlo dejaría
reservar a nombre de otro. Sin sesión se sigue usando
`POST /booking/public/appointments`, que reserva como invitado.

Las dos rutas pueden responder **409** si el correo o el teléfono que se manda ya
es de otra ficha de ese negocio: el contacto es único por negocio y el 409 de
core sube tal cual, sin decir de quién es la ficha.

### Disponibilidad — `/api/v1/booking/professionals/:professionalId/availability`

Roles a nivel de clase: **OWNER, ADMIN, PROFESSIONAL**.

| Método | Ruta | Roles        | Descripción                            |
| ------ | ---- | ------------ | -------------------------------------- |
| GET    | `/`  | los de clase | Disponibilidad semanal del profesional |
| POST   | `/`  | OWNER, ADMIN | Reemplaza la semana completa           |

El profesional va en la URL y el token no permite comprobar que sea el suyo, así
que reemplazar la semana queda en OWNER y ADMIN: si no, cualquiera del equipo
podría reescribir la agenda de otro.

Al crearse un profesional en core-service, booking recibe
`core.professional.created` y le genera una disponibilidad por defecto de lunes a
domingo, 09:00–18:00.

### Bloqueos — `/api/v1/booking/professionals/:professionalId/blocked-slots`

Roles a nivel de clase: **OWNER, ADMIN**.

| Método | Ruta         | Descripción                                |
| ------ | ------------ | ------------------------------------------ |
| GET    | `/`          | Lista bloqueos                             |
| POST   | `/`          | Crea bloqueo; con repetición, uno por día  |
| DELETE | `/:id`       | Elimina un bloqueo (solo ese día)          |
| DELETE | `/:id/serie` | Elimina la serie entera a la que pertenece |

### Bloqueos del día — `/api/v1/booking/blocked-slots`

Roles a nivel de clase: **OWNER, ADMIN, RECEPTIONIST**. Los bloqueos de todo el
equipo, que es lo que pintan las vistas día y semana de la agenda.

| Método | Ruta             | Descripción                                       |
| ------ | ---------------- | ------------------------------------------------- |
| GET    | `/?date=`        | Bloqueos del equipo ese día                       |
| GET    | `/?date=&hasta=` | Bloqueos del equipo en el rango, `hasta` incluido |

`hasta` es opcional y lo usa la vista semana para traerse los siete días de una
vez; sin él se devuelven los de `date`.

`POST` responde siempre con **una lista** de bloqueos, también cuando se crea uno
solo. Con `repeticion` (`DIARIA` o `SEMANAL`) hace falta `repetirHasta`, y se
crea un bloqueo por cada día que cubra el rango, hasta un tope de 366. Si alguno
de esos días tiene una cita viva bajo la franja no se guarda ninguno, y el error
nombra los días en conflicto.

### Reserva pública — `/api/v1/booking/public`

| Método | Ruta            | Roles   | Descripción                              |
| ------ | --------------- | ------- | ---------------------------------------- |
| POST   | `/appointments` | PÚBLICA | Reserva desde el marketplace, sin cuenta |

La reserva exige **al menos una vía de contacto**: `guestEmail` o `guestPhone`,
uno de los dos. Sin ninguno el negocio recibe un nombre y nada más —no puede
confirmar la víspera, ni avisar de un retraso, ni recolocar el hueco si el
cliente cancela— y el cliente no puede recuperar su cita porque no dejó rastro
con el que identificarse. El teléfono se valida con el mismo formato que la
ficha de cliente, que es de donde sale.

**`branchId` dice a qué sede va el cliente**, y con más de una es obligatorio de
hecho: sin él la cita nace sin local, quien reserva no sabe dónde presentarse y
la recepción de la otra sede no la ve al filtrar. El alta comprueba que la sede
sea del negocio. Cuando además se reserva «con cualquier profesional», se elige
solo entre el equipo de esa sede. Lo mismo vale para `POST /appointments/mine`,
la reserva con sesión iniciada.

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

Pagos manuales, facturas y caja. Base de datos `beautyspot_payment`. Usa el patrón
**Outbox**.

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

El listado filtra por `status`, `method` (que alcanza también las líneas de un
cobro repartido), `from` + `to` y la sede activa. Con `sinFactura=true` deja
fuera los cobros que ya tienen una factura no anulada: son los que el diálogo
de emitir factura ofrece.

Un cobro puede llevar `appointmentId`: entonces el importe tiene que coincidir
con el de la cita —contando lo que rebajen los puntos y el descuento
concedido—, el `clientId` tiene que ser el de la cita, esa cita no se puede
cobrar dos veces mientras el cobro siga vivo, y el evento `payment.registered`
sale con los servicios que se vendieron. Sin él es una venta suelta, con el
importe tecleado a mano, y `clientId` tiene que ser una ficha del negocio. Los
dos ids son UUID; cualquier otro caso responde **400**.

`amount` es lo cobrado por los servicios. Encima puede llevar:

- **`descuentoComercial`** con su **`motivoDescuento`**, que es obligatorio. Lo
  aplican solo OWNER y ADMIN: recepción cobra, pero no descuenta, y su intento
  responde 403. Es distinto del descuento por canje de puntos, que sale de
  `puntosUsados`; el negocio necesita saber cuánto regaló por cada vía.
- **`propina`**, que se suma a lo que entra pero no es ingreso del negocio: no
  cuenta como venta ni se factura. Se atribuye al profesional de la cita.
- **`metodos`**, el reparto del cobro entre varios medios («20.000 en efectivo y
  el resto con tarjeta»), como lista de `{ method, amount }` de hasta cuatro
  entradas sin repetir medio. Tiene que sumar `amount` + `propina`. Cuando
  viene, el cobro se guarda con `method: "MIXED"` y el detalle en sus líneas;
  la caja recibe un movimiento por medio, de modo que el arqueo solo cuadra el
  cajón contra la parte en efectivo.

`puntosUsados` los reserva core antes de registrar el cobro. Su **409** —el
cliente no tiene puntos suficientes o no es de ese negocio— se traduce a **400**
con ese mensaje. Cualquier otro fallo de la llamada responde **503** y se
escribe en el log: que core no conteste no es lo mismo que un saldo corto, y al
cajero se le dice cuál de las dos cosas pasa.

`PATCH /:id` no corrige un cobro repartido: tiene varias partes y varios
movimientos de caja detrás, así que la vía es la devolución.

`PATCH /:id` corrige un cobro ya registrado (importe, método, referencia o
notas) y exige un `reason`, que queda escrito en el pago junto a quién y cuándo
lo corrigió. Solo se admite mientras la sesión de caja que recogió el cobro siga
abierta: cerrada la caja el arqueo ya está firmado, así que a partir de ahí la
vía es `POST /:id/refund`. El movimiento de caja se ajusta en la misma
transacción, y un cambio de importe emite `payment.payment.corrected` con la
diferencia y el día del cobro original, para que las métricas no se descuadren.

`POST /:id/refund` devuelve un cobro `COMPLETED` o `PARTIALLY_REFUNDED`, entero
o en parte, dentro de los 30 días. Sin `refundAmount` devuelve todo lo que queda;
con él, nunca más de lo que queda (**400**). Las devoluciones se acumulan en
`refundAmount`: el cobro queda `PARTIALLY_REFUNDED` mientras falte algo y
`REFUNDED` al cubrirlo. Del cajón sale como mucho el efectivo que entró, menos
lo que ya salió en devoluciones anteriores. Una cita cancelada o no asistida no
se cobra (**400**), y un segundo cobro de la misma cita que choca con el primero
responde **409**. Un cobro devuelto en parte se factura por lo que se quedó el
negocio.

`GET /cobradas` acepta `appointmentIds` (lista separada por comas, máximo 100) y
responde con los identificadores que ya tienen cobro. Booking no sabe de pagos,
así que es la vía para no ofrecer una cita que el servidor va a rechazar.

### Facturas — `/api/v1/payment/invoices`

Roles a nivel de clase: **OWNER, ADMIN**.

| Método | Ruta            | Roles                      | Descripción                   |
| ------ | --------------- | -------------------------- | ----------------------------- |
| POST   | `/`             | OWNER, ADMIN, RECEPTIONIST | Crea factura                  |
| GET    | `/`             | OWNER, ADMIN, RECEPTIONIST | Lista facturas                |
| GET    | `/mine`         | CLIENT                     | Sus facturas, desde el portal |
| GET    | `/mine/:id/pdf` | CLIENT                     | Descarga el PDF de una suya   |
| GET    | `/:id`          | OWNER, ADMIN               | Detalle                       |
| PATCH  | `/:id/status`   | OWNER, ADMIN               | Cambia el estado              |
| GET    | `/:id/pdf`      | OWNER, ADMIN, RECEPTIONIST | Descarga el PDF               |

`POST /` emite de dos maneras. Con **`paymentId`**, la factura sale de un cobro
completado: el cliente y las líneas se toman de él —los servicios de su cita, o
una sola línea si es un cobro suelto— y el importe cobrado es el **total**, con
el impuesto dentro, así que la base se calcula descontándolo y la factura cuadra
al peso con lo que se pagó. Con **`clientId` + `items`** se factura a mano y el
impuesto se suma sobre las líneas; `clientId` tiene que ser una ficha del
negocio (400 si no). Un cobro se factura una vez
(`uq_invoices_cobro`, que deja fuera las anuladas): repetirlo responde 409.
RECEPTIONIST solo emite con `paymentId`; sin él responde 403.

Completar una cita con cobro emite además su factura cuando quien la cierra
puede facturar y deja marcada «Emitir factura del cobro»: el panel encadena
`POST /booking/appointments/:id/complete`, `POST /payment/payments` y
`POST /` con el `paymentId` devuelto.

El tipo impositivo sale de `facturacion.tasaDeImpuesto` del negocio (en
porcentaje; sin configurar, el IVA colombiano) y **cada factura lo congela**: una
factura de ayer no se reimprime con el impuesto de mañana. Si core no responde,
`POST /` falla con **503** y no consume número: la serie y el tipo no se suplen
con los de por defecto.

Internas (`x-internal-secret`):

| Método | Ruta                                                                 | Descripción                                                                                |
| ------ | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| GET    | `/internal/invoices/:id/pdf?businessId=<negocio>`                    | PDF de la factura, que el correo de la factura adjunta                                     |
| GET    | `/internal/payments/por-solicitud/:solicitudId?businessId=<negocio>` | `{ existe }`: si el intento de cobro se registró; lo pregunta el barrido de canjes de core |

### Caja — `/api/v1/payment/cash-register`

Roles a nivel de clase: **OWNER, ADMIN, RECEPTIONIST**.

| Método | Ruta             | Descripción                        |
| ------ | ---------------- | ---------------------------------- |
| POST   | `/open`          | Abre sesión de caja                |
| POST   | `/:id/close`     | Cierra con arqueo                  |
| POST   | `/:id/movements` | Registra movimiento                |
| GET    | `/active`        | Sesión abierta actual              |
| GET    | `/history`       | Histórico de sesiones              |
| GET    | `/:id/summary`   | Resumen de una sesión              |
| GET    | `/:id/corte`     | Corte X: arqueo parcial sin cerrar |

> **Un negocio no puede tener dos cajas abiertas a la vez.** La garantía es del
> índice único parcial `uq_cash_sessions_open_per_business`
> (`WHERE closed_at IS NULL`), no sólo de la comprobación en código: esta última es
> un check-then-act y dos aperturas simultáneas podrían pasarla. Está declarado en
> la entidad y en la migración `CashSessionSingleOpen1700000000003`, y verificado
> por un test de integración contra Postgres real.

---

## notification-service (3005)

Notificaciones in-app, preferencias y correo. Base de datos `beautyspot_notification`.

### Notificaciones — `/api/v1/notification/notifications`

Roles a nivel de clase: **OWNER, ADMIN, PROFESSIONAL, CLIENT**.

El destinatario sale siempre del token; el negocio sólo acota el listado, así que
el cliente final —que no pertenece a ninguno— las ve todas.

| Método | Ruta             | Descripción                |
| ------ | ---------------- | -------------------------- |
| GET    | `/`              | Notificaciones del usuario |
| GET    | `/unread-count`  | Número de no leídas        |
| POST   | `/:id/read`      | Marca una como leída       |
| POST   | `/mark-all-read` | Marca todas como leídas    |

Crear una notificación no es una operación de usuario: la hacen los servicios por
`POST /internal/notifications`, tras el secreto interno.

### Preferencias — `/api/v1/notification/notification-preferences`

Roles a nivel de clase: **OWNER, ADMIN, PROFESSIONAL**.

| Método | Ruta | Descripción               |
| ------ | ---- | ------------------------- |
| GET    | `/`  | Preferencias del usuario  |
| POST   | `/`  | Crea o actualiza (upsert) |

### Correo (internos) — `/internal/emails`

Los disparan otros servicios; requieren `x-internal-secret`. SMTP configurado con
las `SMTP_*` del `.env`.

| Método | Ruta                        | Correo que envía           |
| ------ | --------------------------- | -------------------------- |
| POST   | `/appointment/confirmation` | Confirmación de cita       |
| POST   | `/appointment/reminder-24h` | Recordatorio 24 h antes    |
| POST   | `/appointment/reminder-1h`  | Recordatorio 1 h antes     |
| POST   | `/appointment/cancelled`    | Cita cancelada             |
| POST   | `/invoice`                  | Factura                    |
| POST   | `/password-reset`           | Recuperación de contraseña |
| POST   | `/welcome`                  | Bienvenida                 |
| POST   | `/monthly-report`           | Informe mensual            |

### Notificaciones (internos) — `/internal/notifications`

| Método | Ruta | Descripción                                       |
| ------ | ---- | ------------------------------------------------- |
| POST   | `/`  | Crea una notificación a petición de otro servicio |

---

## marketplace-service (3006)

Perfiles públicos, búsqueda, feed y reseñas. Base de datos `beautyspot_marketplace`.

### Perfiles de negocio (gestión) — `/api/v1/marketplace/business-profiles`

| Método | Ruta              | Roles        | Descripción                                                                   |
| ------ | ----------------- | ------------ | ----------------------------------------------------------------------------- |
| POST   | `/`               | OWNER, ADMIN | Da de alta el perfil                                                          |
| GET    | `/`               | OWNER, ADMIN | Perfil del negocio propio                                                     |
| PUT    | `/config`         | OWNER, ADMIN | Actualiza la configuración; con `updatedAt`, 409 si otra persona guardó antes |
| POST   | `/gallery`        | OWNER, ADMIN | Añade imágenes subidas a la galería, hasta 24                                 |
| PUT    | `/gallery`        | OWNER, ADMIN | Actualiza una imagen                                                          |
| DELETE | `/gallery/:index` | OWNER, ADMIN | Quita una imagen                                                              |
| POST   | `/publish`        | OWNER, ADMIN | Publica el perfil                                                             |
| POST   | `/unpublish`      | OWNER, ADMIN | Lo retira del marketplace                                                     |

`POST /` es por donde el negocio entra en el marketplace, y es el que usa el
panel; `/internal/business-profiles/sync` queda para la sincronización entre
servicios, que por eso recibe el negocio en el cuerpo y no del token. El alta no
publica: el perfil nace en borrador y sale a la portada cuando el dueño pulsa
`POST /publish`. El enlace público se deriva del nombre si no se manda, numerando
al chocar; el que llega escrito se respeta o se rechaza con 409, porque puede
estar ya repartido. También responde 409 si el negocio ya tiene perfil. Al
darse de alta copia el logo y la portada que el negocio ya tuviera en core.

La galería y la imagen de la historia solo aceptan imágenes subidas por el
negocio (ver `/api/v1/core/images`); la que se quita se borra del almacén.

**Guardar sobre un perfil que cambió avisa.** El `PUT /config` admite
`updatedAt`, que no es un campo del perfil sino la versión con la que se cargó el
formulario. Si viene y el perfil ya cambió, se responde **409** con código
`EDICION_SIMULTANEA` en vez de dejar que la última escritura gane en silencio; el
cotejo va bajo bloqueo de la fila, así que dos guardados simultáneos no pasan los
dos. Sin él se escribe sin cotejar, como en clientes y servicios.

### Perfiles públicos — `/api/v1/marketplace/profiles`

| Método | Ruta                                     | Descripción                      |
| ------ | ---------------------------------------- | -------------------------------- |
| GET    | `/:slug`                                 | Perfil público del negocio       |
| GET    | `/:slug/professionals/:professionalSlug` | Perfil público de un profesional |

### Perfiles de profesional — `/api/v1/marketplace/professional-profiles`

| Método | Ruta                          | Roles        | Descripción                |
| ------ | ----------------------------- | ------------ | -------------------------- |
| PUT    | `/:professionalId`            | OWNER, ADMIN | Actualiza el perfil        |
| PUT    | `/:professionalId/visibility` | OWNER, ADMIN | Muestra u oculta el perfil |

### Búsqueda y feed

| Método | Ruta      | Roles   | Descripción                       |
| ------ | --------- | ------- | --------------------------------- |
| GET    | `/search` | PÚBLICA | Búsqueda con filtros, paginada    |
| GET    | `/feed`   | PÚBLICA | Feed de actividad del marketplace |

`/search` devuelve `{ data, meta }` como el resto de listados. Con
`type=all` la página trae seguidas la de negocios y la de profesionales, y
`meta.total` es la suma de las dos.

El texto (`q` y `city`) admite 100 caracteres, ignora tildes y mayúsculas, y la
respuesta se cachea 60 segundos por combinación de filtros, igual que el feed:
un perfil recién publicado puede tardar ese minuto en aparecer.

### Reseñas — `/api/v1/marketplace/reviews`

| Método | Ruta                            | Roles        | Descripción                                   |
| ------ | ------------------------------- | ------------ | --------------------------------------------- |
| POST   | `/`                             | CLIENT       | Crea reseña; el negocio lo aporta la cita     |
| GET    | `/business/:businessId`         | PÚBLICA      | Reseñas del negocio, paginadas                |
| GET    | `/business/:businessId/summary` | PÚBLICA      | Resumen y media de valoración                 |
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

Los dos listados públicos de reseñas devuelven `{ data, meta }` y sirven una
proyección sin el cliente que la escribió, la cita ni el recuento de denuncias.

Una reseña son estrellas y comentario: no admite fotos.

Ocultar una reseña la retira del listado público, pero **sigue contando en la
media y en el total** del negocio y del profesional. La moderación existe para
retirar un insulto o un dato personal publicado, no para subir la nota.

`GET /mine` acepta `appointmentIds` (lista separada por comas, máximo 200) para
responder solo por esas citas: es lo que necesita el listado del cliente para
marcar cuáles ya valoró, sin arrastrar un historial que crece con cada visita.

### Internos

| Método | Ruta                                                   | Descripción                     |
| ------ | ------------------------------------------------------ | ------------------------------- |
| POST   | `/internal/business-profiles/sync`                     | Sincroniza el perfil desde core |
| GET    | `/internal/business-profiles/id/:id`                   | Perfil por id                   |
| GET    | `/internal/professional-profiles/business/:businessId` | Profesionales de un negocio     |
| GET    | `/internal/professional-profiles/:id`                  | Profesional por id              |

---

## analytics-service (3007)

KPIs, métricas y reportes. Base de datos `beautyspot_analytics`. Todos los
controladores exigen **SUPER_ADMIN, OWNER o ADMIN**.

### Dashboard — `/api/v1/analytics/dashboard`

| Método | Ruta                 | Descripción                                      |
| ------ | -------------------- | ------------------------------------------------ |
| GET    | `/kpis`              | KPIs del periodo, con el anterior si se compara  |
| GET    | `/top-professionals` | Ranking de profesionales del periodo             |
| GET    | `/revenue-chart`     | Serie de ingresos para la gráfica (`days`)       |
| GET    | `/retencion`         | Tasa de retorno y frecuencia de visita           |
| GET    | `/servicios`         | Rentabilidad e ingreso por hora de cada servicio |

`/kpis`, `/top-professionals` y `/servicios` aceptan el periodo en `from` y `to`
(días de calendario `AAAA-MM-DD`, ambos extremos incluidos). Van juntos: mandar
solo uno es un 400, y un periodo invertido también —darle la vuelta devolvería
cifras de un periodo que nadie pidió—. Sin periodo son los últimos treinta días,
hoy incluido, que es lo que consume el panel de inicio.

`/kpis?comparar=true` añade `comparado` con las mismas cifras del periodo
inmediatamente anterior y de la misma duración. Se cuenta en días y no en meses:
comparar febrero contra enero mediría el calendario y no el negocio.

La respuesta de `/kpis` trae `today` con los contadores del día y `periodo` con
los agregados del rango, incluido el `dias` que abarca —es el divisor del
promedio diario, y por eso viaja—. `/retencion` **no** se acota al periodo: el
retorno se mide sobre toda la vida del cliente, porque quien vuelve cada cuatro
meses no cabe en una semana.

### Métricas — `/api/v1/analytics/metrics`

| Método | Ruta                      | Descripción                           |
| ------ | ------------------------- | ------------------------------------- |
| GET    | `/`                       | Consulta métricas                     |
| POST   | `/daily/increment`        | Incrementa una métrica diaria         |
| POST   | `/professional/increment` | Incrementa una métrica de profesional |

> Los endpoints de incremento son **INCREMENT**, no SET: se resuelven con upserts
> atómicos en SQL para que dos eventos concurrentes no se pisen.

`GET /` exige `from` y `to` y devuelve todas las filas diarias del negocio y de
cada profesional en ese periodo, que puede abarcar hasta **366 días**; uno más
largo o al revés responde **400**.

### Reportes — `/api/v1/analytics/reports`

| Método | Ruta             | Descripción             |
| ------ | ---------------- | ----------------------- |
| GET    | `/revenue`       | Informe de ingresos     |
| GET    | `/professionals` | Informe por profesional |
| GET    | `/appointments`  | Informe de citas        |

Los tres exigen `from` y `to`. `/professionals` devuelve un identificador por
fila y ninguna cifra de nombre: analytics no guarda los nombres del equipo, que
son del core y pueden cambiar, así que quien pinte la tabla los resuelve contra
`GET /core/professionals`. Un profesional dado de baja sigue apareciendo, porque
su trabajo cuenta en el periodo.

---

## api-gateway (3000)

| Método | Ruta                      | Roles   | Descripción                                      |
| ------ | ------------------------- | ------- | ------------------------------------------------ |
| GET    | `/health`                 | PÚBLICA | Salud del conjunto, sin desglose                 |
| GET    | `/health/detalle`         | INTERNA | Estado servicio a servicio; exige el secreto     |
| ALL    | `/api/v1/:service/*splat` | —       | Reenvía al microservicio bajo el circuit breaker |

> La ruta comodín es `:service/*splat`, con el comodín **nombrado**: Express 5
> (path-to-regexp v8) ya no acepta un `*` suelto. Hay un test de regresión que lo
> cubre en `proxy.controller.spec.ts`.

El gateway también aplica **rate limiting** con Redis, configurable con
`RATE_LIMIT_AUTH_MAX` y `RATE_LIMIT_GENERAL_MAX`. Toda respuesta lleva
`RateLimit-Limit`, `RateLimit-Remaining` y `RateLimit-Reset` —los segundos que le
quedan a la ventana—, de modo que una integración sepa cuánto le falta antes de
chocar en vez de descubrirlo reintentando. El 429 añade `Retry-After` con esos
mismos segundos, y su mensaje los nombra: "Demasiados intentos. Espera 42
segundos y vuelve a intentarlo."

---

## Eventos de RabbitMQ

La API no es el único contrato entre servicios: hay 35 nombres de evento
declarados como constantes en `packages/event-types/src/` —de los que hoy
circulan 30; el detalle de quién publica y quién consume cada uno está en
[04-ARQUITECTURA.md](04-ARQUITECTURA.md#71-catalogo-de-eventos)—. Siguen el
patrón `{servicio}.{agregado}.{acción}`:

| Familia          | Eventos                                                                                                                                                                                                                          |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth.*`         | `user.registered`, `user.profile-updated`, `registro.duplicado`, `cuenta.bloqueada`, `staff.alta`, `user.logged-in`, `password-reset.requested`, `email-verification.requested`, `membership.created`, `membership.role-changed` |
| `core.*`         | `business.created`, `business.updated`, `business-hours.updated`, `business-config.updated`, `professional.created`, `service.created`, `service.updated`, `client.created`, `client.birthday`, `client.merged`                  |
| `booking.*`      | `appointment.created`, `.confirmed`, `.cancelled`, `.completed`, `.no-showed`, `.rescheduled`, `.reminder-due`                                                                                                                   |
| `payment.*`      | `payment.registered`, `payment.corrected`, `invoice.generated`, `points.redeemed`, `refund.processed`, `cash.session.closed`                                                                                                     |
| `marketplace.*`  | `review.created`, `review.updated`                                                                                                                                                                                               |
| `notification.*` | `email.queued`, `email.sent`, `email.failed`                                                                                                                                                                                     |

Los servicios que publican eventos de forma crítica (auth, booking, core,
marketplace y payment) usan el patrón **Transactional Outbox**: el evento se
escribe en la tabla `outbox_messages` dentro de la misma transacción que el
cambio de negocio, y un worker lo publica después. Así nunca hay un cambio sin
evento ni un evento sin cambio.

Dos de esos eventos no nacen de una petición sino de un sondeo periódico:
`booking.appointment.reminder-due` (`RemindersWorker`) y `core.client.birthday`
(`CumpleanosWorker`). Ambos marcan en la propia fila lo que ya emitieron —dentro
de la transacción del outbox— para no repetirse aunque haya varias instancias
sondeando a la vez.

Ver [04-ARQUITECTURA.md](04-ARQUITECTURA.md) para la topología de exchanges y colas.

# BeautySpot — Arquitectura

Qué piezas hay, cómo se hablan y por qué están así. Todo lo que este documento
afirma existe en el código; si algo no cuadra, el error es del documento.

## 1. Visión general

BeautySpot es una plataforma SaaS multi-tenant: 8 servicios NestJS (un gateway y
siete microservicios) que se hablan por HTTP interno y por eventos de RabbitMQ,
con un único frontend Next.js. El monorepo se gestiona con Turborepo, cada
servicio es dueño de su base de datos y en desarrollo la infraestructura la
levanta Docker Compose.

### Principios

1. **Database-per-service**: cada servicio es dueño de sus datos y solo los
   expone por API. Ninguno se conecta a la base de otro.
2. **Eventos por Outbox**: los cambios de estado se propagan por eventos, y
   todos salen por el Outbox, en la misma transacción que el cambio.
3. **API Gateway**: único punto de entrada. Enruta, autentica y resuelve el
   tenant; **autorizar es cosa de cada servicio**.
4. **Multi-tenancy lógica**: `businessId` en las tablas de negocio, y un guard
   que comprueba que el usuario pertenece al negocio que pide.
5. **Degradar antes que caer**: lo accesorio falla en abierto. Si core no
   responde, el huso del negocio cae al de por defecto y la reserva sigue; lo
   que no puede degradarse —cobrar, reservar— falla y lo dice.
6. **Las invariantes, en la base**: donde una comprobación en código sería un
   _check-then-act_, hay además un índice único que lo garantiza.

---

## 2. Diagrama

```
                        Navegador
                            |
                   apps/frontend (Next.js 16)
                   dev :8080 — panel, marketplace
                   y perfil público son rutas de
                   la MISMA aplicación
                            |
                    /api/* (rewrite de Next)
                            v
              +---------------------------------+
              |      API GATEWAY  :3000         |
              |  rate limit · CSRF · JWT        |
              |  tenant · circuit breaker       |
              +----------------+----------------+
                               |  /api/v1/{servicio}/{ruta}
     +---------+---------+-----+-----+---------+---------+---------+
     v         v         v           v         v         v         v
  AUTH      CORE     BOOKING     PAYMENT    NOTIF.   MARKETPL.  ANALYTICS
  :3001     :3002     :3003       :3004     :3005     :3006      :3007
     |         |         |           |         |         |         |
     +---------+---------+-----+-----+---------+---------+---------+
                               |
     +-------------------------+--------------------------+
     v                         v                          v
  PostgreSQL 16            RabbitMQ 4                   Redis
  host :5433               beautyspot.events (topic)    tokenVersion, refresh
  7 bases, 1 motor,        + reintentos + dlx           vivos, caché, rate
  1 usuario por base       1 cola por servicio/evento   limit
```

En producción, delante del gateway hay un reverse proxy con certificado que no
está en el repositorio; es parte del checklist de [../DEPLOY.md](../DEPLOY.md).

---

## 3. API Gateway

### Responsabilidades

El gateway hace cinco cosas, y **autorizar no es una de ellas**:

1. **Enrutar**: un solo controlador comodín, `@All(":service/*splat")`, que
   quita su propio prefijo y reenvía a `<SERVICE_URL><ruta>`. No conoce las
   rutas de los servicios: si el nombre del servicio es válido, reenvía lo que
   venga. La forma de la URL y el sufijo `-service` están en
   [API.md](API.md#url-y-enrutado-del-gateway).
2. **Autenticar, de forma opcional**: si la petición trae token y es válido
   (firma y expiración), `AuthGatewayGuard` adjunta el usuario; si no trae o no
   vale, sigue como anónima. Qué ruta es pública lo decide cada servicio con su
   `JwtAuthGuard` global y `@Public()`.
3. **Resolver el tenant**: saca el negocio del token y lo reenvía como
   `x-business-id` (6.2).
4. **Limitar el tráfico**: `RateLimitGuard` cuenta por IP en Redis con cuatro
   presupuestos: credenciales, reserva pública de invitado, subida de imágenes
   y el general. Las credenciales y la reserva pública cuentan además por la
   cuenta o el contacto que nombran, y **fallan en cerrado** si Redis no
   responde; el resto falla en abierto.
5. **Cortar cuando un servicio cae**: cada reenvío va dentro de un circuit
   breaker por servicio (9.3), con timeout (`PROXY_TIMEOUT_MS`, 10 s; 30 s en
   las subidas).

**Quien autoriza es cada servicio**, con `@Roles(...)` y `RolesGuard` sobre el
token que el gateway reenvía. Ponerlo en el gateway obligaría a mantener aquí
una copia de los roles de todas las rutas, que se separaría de los controladores
a la primera.

### Qué se reenvía

| Cabecera        | De dónde sale                                                                           |
| --------------- | --------------------------------------------------------------------------------------- |
| `authorization` | La cabecera entrante o, si no viene, la cookie `bs_access`                              |
| `x-business-id` | El negocio resuelto del token                                                           |
| `x-branch-id`   | La sede que el panel tenga seleccionada, si la manda                                    |
| `x-request-id`  | El identificador de correlación, para poder seguir el salto                             |
| `x-client-ip`   | La IP del cliente según el gateway (`TRUST_PROXY`); la que mande el cliente se descarta |
| `x-deadline`    | Hasta cuándo espera el gateway la respuesta                                             |

El servicio respeta `x-deadline` en sus llamadas internas (`InternalHttpClient`
recorta su timeout al tiempo que queda) y booking lo comprueba antes de guardar
una cita, para no escribir algo que el cliente ya dio por fallido.

### Flujo de una solicitud

```
Navegador -> API Gateway (3000)
                  |
                  +-> 1. Rate limit (Redis)
                  +-> 2. Origen permitido (CSRF) en las peticiones con efecto
                  +-> 3. Si hay token: validar firma y expiración
                  +-> 4. Resolver el negocio del token
                  +-> 5. Reenviar con las cabeceras de arriba, bajo el breaker
                  +-> 6. Responder: lo del servicio tal cual (también un 5xx);
                  |      timeout -> 504, red o circuito abierto -> 503
                  v
              Microservicio: @Public o token vigente (tokenVersion),
                             negocio permitido y @Roles
```

---

## 4. Comunicación entre servicios

### 4.1 Síncrona (HTTP interno)

Para lo que necesita respuesta inmediata del servicio dueño. La hacen las rutas
`internal/*`, a través de `InternalHttpClient` (`packages/nest-common`).

- **Autenticación**: cabecera `x-internal-secret` con `INTERNAL_API_SECRET`, que
  `InternalSecretGuard` comprueba. Tiene que ser **idéntico en los ocho
  servicios**; durante una rotación, `INTERNAL_API_SECRET_ANTERIOR` sigue
  valiendo. El gateway nunca reenvía esa cabecera, así que estas rutas no son
  alcanzables desde fuera.
- **Timeout**: 5 s por defecto, ajustable por llamada y recortado al
  `x-deadline` de la petición en curso.
- **Sin reintentos**: un fallo es un fallo. Lo que no puede perderse no viaja
  por aquí, viaja por el Outbox.
- **Fallar o degradar**, según el caso: `pedir()` lanza
  `ErrorDeServicioInterno`, y `pedirONulo()` devuelve `null` para que quien
  llama siga con un valor por defecto. Así el huso del negocio o su horario no
  tumban una reserva si core no responde.
- **Un rechazo llega tal cual**: si el otro servicio responde 400, 404, 409 o
  422, `ErrorDeServicioInterno` lleva ese estado y su mensaje hasta el cliente.
  Un 5xx, un fallo de red, el timeout y los 401, 403, 408 y 429 (secreto que no
  cuadra, espera o ritmo entre servicios) son un 503. El estado original queda
  en `estado` para quien necesite distinguirlo.

**Ejemplo**: booking pide a core el precio y la duración reales de los servicios
de una cita (`POST /internal/services/resolve`), en vez de fiarse de lo que
envíe el navegador.

### 4.2 Asíncrona (RabbitMQ)

Para propagar cambios sin esperar respuesta. El catálogo y la topología están en
el apartado 7.

**Formato del evento** (`IBaseEvent`, en `packages/event-types`):

```json
{
  "eventId": "uuid",
  "eventType": "booking.appointment.created",
  "timestamp": "2026-08-11T10:30:00.000Z",
  "correlationId": "uuid",
  "payload": {
    "appointmentId": "uuid",
    "businessId": "uuid",
    "clientId": "uuid",
    "professionalId": "uuid",
    "date": "2026-08-20",
    "startTime": "14:00",
    "services": [
      { "serviceId": "uuid", "name": "Corte", "price": 25000, "duration": 30 }
    ]
  }
}
```

No lleva versión ni origen: el origen ya está en el `eventType`.

`eventId` es lo que sostiene la idempotencia: **es estable entre reentregas**, y
los consumidores de core, booking, notification y analytics lo guardan en
`processed_events` para descartar lo que ya aplicaron. Sin eso, una reentrega
volvería a sumar los puntos de fidelidad o a incrementar dos veces la métrica
del día.

---

## 5. Autenticación

### 5.1 Registro

```
1. POST /api/v1/auth/register  { email, password, name, phone? }

2. Auth valida los datos (class-validator)
   - Email único en la plataforma
   - Contraseña: 10 caracteres, mayúsculas + minúsculas + dígitos, y no común

3. Hashea la contraseña (bcrypt, 12 rondas) y crea el usuario con
   email_verified = false

4. En la misma transacción guarda el hash del token de confirmación
   (24 h, un solo uso) y encola por Outbox
   -> auth.user.registered  y  auth.email-verification.requested

5. Notification consume ambos: bienvenida y enlace de confirmación

6. Respuesta: { message }, sin tokens ni usuario. La cuenta no entra hasta
   canjear el enlace en POST /api/v1/auth/verify-email, donde se elige la
   contraseña definitiva
```

Si el correo **ya tiene cuenta** no se crea nada, pero la respuesta es la misma:
distinguir los dos casos convertiría el alta en una lista de qué correos están
registrados. Lo que cambia es el evento: `auth.registro.duplicado`, que avisa al
dueño de la cuenta con el enlace para recuperar la contraseña.

### 5.2 Login

```
1. POST /api/v1/auth/login  { email, password }

2. Auth busca el usuario y compara la contraseña (bcrypt.compare)

3. Comprueba el bloqueo vigente para esa cuenta desde esa IP (x-client-ip):
   el de la IP en bloqueos_de_acceso o el de la cuenta entera en
   users.locked_until. Solo lo dice a quien acierta la contraseña; después
   comprueba que la cuenta esté activa y el correo confirmado

4. Si es correcto:
   a. Access token (HS256 con JWT_SECRET, 15 min por defecto)
      { sub, email, role, businessId, businessIds, memberships,
        tokenVersion, typ: "access" }
   b. Refresh token (HS256 con JWT_REFRESH_SECRET, 7 días), con su propio
      jti, que se guarda en el conjunto de refresh vivos del usuario en Redis
   c. Borra los fallos de esa IP y reinicia los de la cuenta

5. Si falla, suma un fallo a dos contadores:
   a. El de la cuenta desde esa IP: al llegar a 5 bloquea esa IP 15 min, y
      cada bloqueo encadenado dobla la espera hasta 24 h
   b. El de la cuenta entera: al llegar a 50, el mismo bloqueo para todas
      las IP
   c. Cada bloqueo avisa al titular por correo (auth.cuenta.bloqueada), a lo
      sumo una vez por hora. Recuperar la contraseña los levanta todos

6. Respuesta: el gateway convierte los tokens en cookies httpOnly —bs_access
   y bs_refresh, esta solo para /api/v1/auth/refresh— y una cookie legible
   bs_session con rol, negocio y vencimiento, para que el navegador hidrate
   la sesión sin leer el token
```

`JWT_SECRET` tiene que ser **idéntico en auth-service y api-gateway**: uno firma
y el otro verifica. Si no lo es, todo responde 401.

### 5.3 Validación del token y revocación

El gateway solo verifica firma y expiración (sección 3). **La revocación la
comprueba cada microservicio**: el `JwtAuthGuard` de `packages/nest-common`
compara el `tokenVersion` del token con el vigente del usuario. Un logout o un
cambio de contraseña suben esa versión, y eso invalida al momento los tokens ya
emitidos, sin lista negra token a token.

**Redis es caché; la fuente de verdad es auth-service**, que guarda la versión
en `users`. Si la clave no está en Redis (un `FLUSHALL`, un failover, una
evicción), el guard la pide a auth por HTTP interno
(`GET /internal/users/:id/token-version`) y repuebla la caché. Si tampoco puede
preguntar, la petición pasa salvo en las rutas marcadas `@SesionVerificable()`,
que responden 503: dejar leer un listado sin poder comprobar la revocación es
asumible, ejecutar una acción no.

El servicio recibe el token entero y saca de él lo que necesita con
`@CurrentUser()`; el gateway no inyecta cabeceras de usuario ni de rol.

### 5.4 Refresh con rotación y detección de reuso

```
1. POST /api/v1/auth/refresh; el gateway pone en el cuerpo el refresh de la
   cookie bs_refresh

2. Auth verifica la firma, la versión de token y que el jti siga en el
   conjunto de vivos del usuario

3. Canjearlo lo retira de ese conjunto y emite un par nuevo, con jti nuevo

4. Si llega un jti que ya no está vivo, alguien reutiliza uno gastado: se
   revocan TODAS las sesiones del usuario (bumpVersion)
```

En el navegador, la renovación la dispara `lib/api.ts` ante un 401: varias
peticiones caducadas a la vez comparten **una sola** renovación
(`renovacionEnCurso`) y después reintentan.

---

## 6. Multi-tenancy

### 6.1 Modelo

Cada servicio tiene su propia base, y dentro de ella los datos de todos los
negocios conviven separados por la columna `businessId` (ADR-002).

### 6.2 Resolución del tenant

Desde el token (`ProxyService.negocioDeLaPeticion`), que es el único camino. El
JWT trae `businessId` y `businessIds`. Si el cliente pide un negocio concreto
con `x-business-id`, se respeta **solo si tiene membresía en él**; si no, 403.
`SUPER_ADMIN` puede pedir cualquiera. Sin cabecera se usa el suyo por defecto.

Atender esa cabecera es un requisito: quien trabaja en dos negocios necesita
decir en cuál está operando. Lo que no puede es pedir uno que no sea suyo.

No hay resolución por subdominio (`{slug}.beautyspot.co`): el escaparate público
resuelve el negocio por el slug de la ruta (`/marketplace/business/{slug}`), sin
tenant.

### 6.3 Filtro obligatorio de businessId

Lo aplica `BusinessScopeGuard` (`packages/nest-common`), global en los siete
microservicios. Comprueba, por este orden:

1. Que la cabecera `x-business-id` esté presente y sea un **UUID válido**
   (si no, 400).
2. Que el negocio pedido esté entre los del token (`businessIds`, o
   `businessId` si solo hay uno). Si no, 403.
3. `SUPER_ADMIN` se salta el punto 2.

**No** se aplica en: rutas `@Public()`, las marcadas `@SkipBusinessScope()`
(cuyo sujeto es el usuario y no el negocio: su perfil, sus citas, sus facturas),
`/health` y las rutas internas, que ya van tras el secreto.

Del guard sale `request.businessId`, que lee el decorador `@BusinessId()`. A
partir de ahí filtrar es cosa de cada consulta; el CRUD compartido
(`TenantCrudService`) lo hace por su cuenta.

### 6.4 Entidades globales y de negocio

| Tipo       | Ejemplos                                                                            | `business_id` | Aislamiento                                 |
| ---------- | ----------------------------------------------------------------------------------- | ------------- | ------------------------------------------- |
| Global     | `users`, `password_resets`, `email_verifications`, `audit_logs`                     | No lleva      | Por `user_id`                               |
| De negocio | `businesses` y todo lo que cuelga: profesionales, servicios, clientes, citas, pagos | Obligatorio   | Por `business_id`                           |
| Híbrida    | `notifications`, `memberships`                                                      | Lo lleva      | Por `user_id`, acotado por negocio si viene |

`memberships` lleva `business_id` porque _es_ el vínculo con el negocio, pero
vive en la base de auth, junto a `users`.

---

## 7. Eventos

<a id="71-catalogo-de-eventos"></a>

### 7.1 Catálogo de eventos

Los nombres viven en `packages/event-types/src/index.ts` (`EventNames`),
compartidos por productores y consumidores para que nadie escriba la cadena a
mano. Son **29**, con el patrón `{servicio}.{agregado}.{accion}`, y todos tienen
al menos un consumidor.

| Routing key                         | Publica          | Consume                       |
| ----------------------------------- | ---------------- | ----------------------------- |
| `auth.user.registered`              | Auth             | Notification                  |
| `auth.user.profile-updated`         | Auth             | Core                          |
| `auth.registro.duplicado`           | Auth             | Notification                  |
| `auth.cuenta.bloqueada`             | Auth             | Notification                  |
| `auth.staff.alta`                   | Auth             | Notification                  |
| `auth.password-reset.requested`     | Auth             | Notification                  |
| `auth.email-verification.requested` | Auth             | Notification                  |
| `core.business.created`             | Core             | Auth, Notification            |
| `core.business.updated`             | Core             | Marketplace, Booking          |
| `core.business-hours.updated`       | Core             | Booking                       |
| `core.business-config.updated`      | Core             | Booking                       |
| `core.professional.created`         | Core             | Booking, Marketplace          |
| `core.professional.updated`         | Core             | Marketplace                   |
| `core.client.created`               | Core             | Analytics                     |
| `core.client.birthday`              | Core (sondeo)    | Notification                  |
| `core.client.merged`                | Core             | Booking, Payment, Analytics   |
| `booking.appointment.created`       | Booking          | Notification, Analytics       |
| `booking.appointment.confirmed`     | Booking          | Notification, Analytics       |
| `booking.appointment.cancelled`     | Booking          | Notification, Analytics       |
| `booking.appointment.completed`     | Booking          | Notification, Analytics, Core |
| `booking.appointment.no-showed`     | Booking          | Analytics, Core               |
| `booking.appointment.rescheduled`   | Booking          | Notification, Analytics       |
| `booking.appointment.reminder-due`  | Booking (sondeo) | Notification                  |
| `payment.payment.registered`        | Payment          | Notification, Analytics       |
| `payment.payment.corrected`         | Payment          | Analytics                     |
| `payment.invoice.generated`         | Payment          | Notification                  |
| `payment.points.redeemed`           | Payment          | Core                          |
| `payment.refund.processed`          | Payment          | Analytics                     |
| `marketplace.review.created`        | Marketplace      | Notification, Analytics       |

Se publica con `mandatory`, así que un evento sin cola enlazada es un fallo: el
broker lo devuelve, `EventBusService.emit` lanza y el Outbox lo reintenta hasta
que el consumidor declare su cola, o lo marca `DEAD`. Por eso un evento nuevo se
añade junto con quien lo consume.

Los dos marcados **sondeo** no nacen de una petición: `RemindersWorker` (booking)
y `CumpleanosWorker` (core) los encolan desde un `setInterval`, marcando en la
propia fila lo que ya emitieron para no repetirse aunque haya varias instancias.

### 7.2 Publicación: el Outbox

Ningún servicio publica directamente. El cambio y su evento se escriben juntos
(`OutboxService.enqueue` dentro de la transacción, en `outbox_messages`), y
`OutboxRelayWorker` los publica después. Si publicar falla, reintenta con espera
exponencial; agotados `OUTBOX_MAX_ATTEMPTS` (5) intentos, el mensaje queda
`DEAD`. Lo llevan auth, core, booking, marketplace y payment (ADR-006).

### 7.3 Topología de RabbitMQ

**Un solo exchange de eventos**: todos viajan por el topic `beautyspot.events`
(`EVENTS_EXCHANGE`), y cada consumidor se queda con los suyos por routing key.

Cada servicio tiene **su propia cola por evento**, nombrada
`nombreDeCola(servicio, evento)` —`notification.booking.appointment.created`—,
de modo que todos reciben el mismo evento y el fallo de uno no deja sin él a los
demás. Las suscripciones se declaran con `suscripcion(servicio, evento)`
(`packages/nest-common`), que fija exchange, cola y manejo de errores.

Cuando un consumidor lanza, el evento no se reencola en bucle:

1. Se aparca en `beautyspot.reintentos.espera` (vía el exchange
   `beautyspot.reintentos`) y vuelve a su cola a los 60 s, con la cabecera
   `x-reintentos` incrementada.
2. Tras 5 reintentos fallidos va a `beautyspot.dlx` y se acumula en
   `beautyspot.dlx.dead`, que es terminal: se revisa y se reprocesa a mano.

```
      auth  core  booking  payment  marketplace   (vía Outbox)
        |     |      |        |         |
        +-----+------+--------+---------+
                     |
        +------------v--------------+
        |  beautyspot.events (topic)|
        +------------+--------------+
                     |  una cola por (servicio, evento)
   +-----------------+------------------+
   |                 |                  |
 notification.     analytics.         core.
 booking.appo…     booking.appo…      payment.poin…
   |                 |                  |
   +------ falla ----+------------------+
                     |
     beautyspot.reintentos.espera (60 s) --> vuelve a su cola
                     |
            tras 5 reintentos
                     v
     beautyspot.dlx --> beautyspot.dlx.dead
```

---

## 8. Database-per-service

### 8.1 Bases de datos

Siete bases en **una sola instancia de Postgres** (el gateway no tiene base). Lo
que aísla es el usuario: cada servicio tiene el suyo, propietario únicamente de
su base, y el `CONNECT` a `PUBLIC` está revocado (`infra/docker/postgres/init.sh`).
El reparto de tablas está en
[05-BASE-DATOS.md](05-BASE-DATOS.md#1-un-motor-siete-bases).

En desarrollo el motor se publica en el **5433** del host; en los tests de
integración, en el **5434**.

### 8.2 Propiedad de los datos

| Servicio     | Es dueño de                                                      | De fuera consume                                                                                                                      |
| ------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Auth         | `users`, `memberships`, tokens de correo y reset, `audit_logs`   | `core.business.created`, para asegurar la membresía del dueño                                                                         |
| Core         | El negocio y todo lo que cuelga: sedes, equipo, catálogo, fichas | Eventos de booking (cita atendida, no-show), de payment (canje de puntos) y `auth.user.profile-updated`                               |
| Booking      | `appointments`, sus líneas, jornadas y bloqueos                  | `core.professional.created`, los cambios del negocio (le invalidan la caché) y `core.client.merged`; catálogo, horario y huso por API |
| Payment      | `payments`, facturas, series y caja                              | `core.client.merged`; cita y cliente por API interna                                                                                  |
| Notification | `notifications` y preferencias                                   | Eventos de auth, booking, core, payment y marketplace                                                                                 |
| Marketplace  | Perfiles públicos, `reviews`, votos y denuncias                  | `core.business.updated` y `core.professional.created`/`updated`, que crean, actualizan y dan de baja los perfiles de profesionales    |
| Analytics    | Las cinco tablas de métricas                                     | Eventos de booking, core, payment y marketplace                                                                                       |

### 8.3 Leer datos ajenos

Ningún servicio se conecta a la base de otro. Hay tres formas de leer datos
ajenos:

1. **Síncrona**: llamada a la ruta `internal/*` del servicio dueño.
2. **Asíncrona**: consumir el evento que los lleva.
3. **Copia controlada**: guardar una copia de solo lectura de lo que llega por
   evento o API. Es lo que hacen marketplace con el nombre y la foto del
   negocio, y `appointment_services` con el precio del catálogo. En el segundo
   caso la copia no es caché sino **registro**: el precio acordado al reservar
   no cambia porque el catálogo suba.

Las columnas que apuntan a otra base —`client_id`, `professional_id`,
`appointment_id`— **no tienen clave ajena**. La integridad referencial acaba en
el borde del servicio, y quien borra tiene que preguntar antes: para eso existe
`GET /internal/appointments/professional/:id/has-history`.

---

## 9. Errores

### 9.1 Formato de error

Lo impone `HttpExceptionFilter` (`packages/nest-common`), global en los ocho
servicios:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Error de validación",
    "details": { "validation": ["email debe ser un correo válido"] }
  },
  "statusCode": 400,
  "timestamp": "2026-08-11T10:30:00.000Z"
}
```

`details` solo aparece en los errores de validación. La correlación no va en el
cuerpo: viaja en la cabecera `x-request-id` y en el log estructurado.

Comportamientos del filtro:

- **Solo registra en el log los 5xx.** Un 400 o un 404 son respuestas normales.
- Si la respuesta ya se envió, no escribe un segundo cuerpo: lo registra y
  calla, en vez de reventar con `ERR_HTTP_HEADERS_SENT` y tapar el error real.
- En un consumidor de RabbitMQ no hay respuesta que escribir, así que
  **relanza** para que el evento siga el camino de reintentos (7.3).

### 9.2 Códigos de error

El filtro deriva el código del estado HTTP:

| HTTP | `error.code`          | Cuándo                                      |
| ---- | --------------------- | ------------------------------------------- |
| 400  | `VALIDATION_ERROR`    | Falla el DTO o la petición no es válida     |
| 401  | `AUTH_UNAUTHORIZED`   | Sin token, inválido, expirado o revocado    |
| 403  | `AUTH_FORBIDDEN`      | Autenticado pero sin el rol, o tenant ajeno |
| 404  | `NOT_FOUND`           | El recurso no existe                        |
| 409  | `CONFLICT`            | Choque de estado                            |
| 429  | `RATE_LIMIT_EXCEEDED` | Demasiadas peticiones                       |
| 500  | `INTERNAL_ERROR`      | Fallo no controlado                         |

Una excepción puede traer su propio `code`, y el filtro lo respeta. Lo usan
`EDICION_SIMULTANEA` (el 409 de la edición optimista, que el frontend distingue
de otros conflictos), `INTERNAL_SECRET_REJECTED` (el 403 del secreto interno,
que activa el reintento con el secreto anterior) y `RATE_LIMIT_UNAVAILABLE` (el
gateway sin Redis en las rutas que fallan en cerrado). El resto de errores de
dominio son excepciones estándar con un mensaje en español que el frontend
muestra tal cual.

### 9.3 Circuit breaker

Vive **en el gateway** (`CircuitBreakerService`), con un estado por servicio de
destino.

```
CLOSED (normal)
  - Se reenvía todo
  - CIRCUIT_BREAKER_THRESHOLD fallos seguidos (5) -> OPEN

OPEN (cortado)
  - Se rechaza sin llamar, con 503
  - Pasados CIRCUIT_BREAKER_TIMEOUT_MS (60 s) -> HALF_OPEN

HALF_OPEN (tanteo)
  - Deja pasar hasta CIRCUIT_BREAKER_HALF_OPEN_MAX_CALLS (3) peticiones a la vez
  - Con 3 éxitos -> CLOSED;  si falla una -> OPEN
```

El estado se guarda **en memoria del proceso**: con varias instancias del
gateway cada una lleva el suyo, lo que basta para dejar de castigar a un
servicio caído y evita que el corte dependa de Redis.

Cuenta como fallo el 5xx del backend, el timeout y el error de red. El 5xx llega
al cliente tal cual lo respondió el servicio; el timeout sale como 504 y el
error de red como 503.

Lo que es culpa de la petición no cuenta: el 4xx del backend es una respuesta
normal, y los rechazos del propio gateway (cabeceras, subida sin longitud o
demasiado grande) se validan antes de entrar al breaker. Si contaran,
cualquiera podría abrir el circuito de un servicio para todos los negocios con
unas pocas peticiones mal formadas.

---

## 10. Convenciones de la API

### 10.1 Rutas

- Recursos en plural: `/api/v1/booking/appointments`,
  `/api/v1/core/professionals`.
- Los métodos HTTP dicen la operación: GET lee, POST crea, PATCH actualiza,
  DELETE elimina; PUT solo donde se reemplaza el recurso entero.
- Las transiciones de estado son subrutas POST:
  `POST /api/v1/booking/appointments/{id}/confirm`, `.../{id}/cancel`.

### 10.2 Versionado

El prefijo `/api/v1/` lo pone y lo quita **el gateway**; los microservicios no
llaman a `setGlobalPrefix`, así que sus controladores cuelgan de la raíz. Solo
existe `v1` y no hay mecanismo de convivencia entre versiones.

### 10.3 Respuesta correcta

Lo pone `TransformInterceptor`, global en los ocho servicios:

```json
{
  "success": true,
  "data": { "...": "el valor que devuelve el controlador" },
  "timestamp": "2026-08-11T10:30:00.000Z"
}
```

Siempre esas tres claves, para un recurso o una colección. En un consumidor de
RabbitMQ el interceptor no envuelve nada.

### 10.4 Paginación

**Por página, no por cursor.** Los listados aceptan `?page=` y `?limit=` y
devuelven `IPaginatedResponse<T>` (`packages/shared-types/src/common.types.ts`),
que el `TransformInterceptor` envuelve a su vez:

```json
{
  "success": true,
  "data": {
    "data": [],
    "meta": {
      "page": 1,
      "limit": 20,
      "total": 137,
      "totalPages": 7,
      "hasNext": true,
      "hasPrev": false
    }
  },
  "timestamp": "2026-08-11T10:30:00.000Z"
}
```

El frontend desenvuelve el `data.data` en `lib/swr.ts` (`paginatedSchema`), que
además **valida la respuesta con Zod en tiempo de ejecución**.

`parsePaginationQuery` (`packages/shared-utils`) resuelve `page`, `limit`,
`sort`, `order` y `search`, y acota tres cosas:

- **`sort` contra una lista blanca** que pasa el controlador; lo que no esté en
  ella cae a `createdAt`.
- **`limit`** a 100 como máximo (20 por defecto).
- **`page`** a 1000 (`MAX_PAGE`): sin tope, `?page=500000&limit=100` genera un
  `OFFSET` de 50 millones que Postgres tiene que leer y descartar.

El resto de filtros los declara cada endpoint en su DTO.

---

## 11. Estructura del monorepo

```
BeautySpot/
+-- apps/
|   +-- frontend/             Next.js 16 (App Router). El único frontend.
|       +-- src/app/          Rutas: dashboard, login, marketplace
|       +-- src/components/   UI compartida
|       +-- src/lib/          api, swr, store, permissions: lo que componen las páginas
|       +-- src/middleware.ts Guarda de UX de /dashboard y /login
|
+-- services/                 Los 8 servicios NestJS
|   +-- api-gateway/          3000  auth, proxy, sesión, rate limit, circuit breaker
|   +-- auth-service/         3001
|   +-- core-service/         3002
|   +-- booking-service/      3003
|   +-- payment-service/      3004
|   +-- notification-service/ 3005
|   +-- marketplace-service/  3006
|   +-- analytics-service/    3007
|
+-- packages/
|   +-- nest-common/          Guards, decoradores, bus, Outbox, caché, salud, observabilidad
|   +-- database/             Entidades base, config de TypeORM, paginación
|   +-- shared-types/         Enums y tipos del dominio
|   +-- shared-utils/         Horas, intervalos de agenda, paginación
|   +-- shared-constants/     Reglas de negocio con nombre
|   +-- event-types/          Nombres, exchanges y payloads de los eventos
|
+-- tools/seed/               Datos de desarrollo
+-- infra/docker/             init.sh de Postgres
+-- env/                      Un fichero de entorno por contenedor (producción)
+-- docs/
+-- .github/workflows/        tests.yml
```

Cada microservicio repite la misma forma dentro de `src/`:

```
src/
+-- modules/<dominio>/        controller + service + module + dto/
+-- entities/                 Entidades TypeORM (payment y notification las
|                             tienen junto a su módulo)
+-- migrations/               Sus migraciones
+-- test/                     setup de unitarios, integration-setup y los *.int-test.ts
+-- orm-entities.ts           La lista que comparten app.module y data-source
+-- data-source.ts            DataSource de la CLI de migraciones
+-- app.module.ts
+-- main.ts                   Arranca con bootstrapMicroservice de nest-common
```

El gateway no sigue esta forma: no tiene base de datos y arranca desde su propio
`main.ts`.

Los paquetes compartidos se resuelven por `node_modules` hacia su
`dist/index.d.ts`, así que hay que compilarlos (`npm run build`) antes de
cualquier cosa que haga type-check contra ellos; sin eso aparece TS2307.

---

## 12. Salud y observabilidad

### 12.1 Salud

Cada microservicio expone `GET /health`, público y compartido desde
`packages/nest-common`: **200 si todo va y 503 si algo falla**.

```json
{
  "status": "healthy",
  "checks": { "database": "up", "redis": "up", "rabbitmq": "up" },
  "timestamp": "2026-08-11T10:30:00.000Z"
}
```

Solo aparecen las dependencias que el servicio tenga inyectadas (se declaran
`@Optional()`).

El gateway tiene su propio `/health`, que consulta el de los siete servicios y
Redis y responde solo `healthy` (200) o `degraded` (503), sin decir quién falla:
es público, y el desglose dibujaría la topología interna. La medición se
reutiliza 5 s. El desglose por servicio está en `GET /health/detalle`, tras el
secreto interno.

### 12.2 Logs y trazas

`StructuredLogger` escribe JSON, y la correlación la sostiene
`requestContextMiddleware` con `AsyncLocalStorage`: el `x-request-id` que entra
por el gateway se propaga al reenvío y a las llamadas internas, y **cada servicio
lo pone en sus líneas de log sin pasarlo por parámetro**.

`LatenciaInterceptor` mide cada petición en los siete microservicios, y el
gateway mide además el salto completo; lo que pase de `UMBRAL_LENTO_MS`
(1000 ms) se registra como aviso.

No hay métricas Prometheus, trazas OpenTelemetry ni agregador de logs.

---

## 13. Decisiones arquitectónicas

### ADR-001: Microservicios en monorepo

**Contexto**: la plataforma podía construirse como monolito o como
microservicios.
**Decisión**: microservicios, en un monorepo.
**Razón**: el dominio tiene límites claros (auth, core, booking, payment,
notification, marketplace, analytics) que encajan con servicios separados. El
monorepo reduce el coste de gestionarlos, y a cambio del overhead operacional se
gana escalado independiente y aislamiento de fallos.

### ADR-002: Multi-tenancy lógica

**Contexto**: los tenants se pueden aislar con bases separadas o con una columna.
**Decisión**: columna `businessId` en las tablas de negocio de cada servicio.
**Razón**: con cientos de negocios, una base por negocio multiplica el coste de
infraestructura y obliga a correr cada migración una vez por negocio. Si la
escala lo pidiera, se puede pasar a schema-per-tenant o database-per-tenant.

### ADR-003: RabbitMQ y no Kafka

**Contexto**: hace falta un broker para los eventos.
**Decisión**: RabbitMQ con un exchange topic.
**Razón**: es más simple de operar, el enrutado por routing key cubre lo que se
necesita y el volumen de eventos no justifica Kafka.

### ADR-004: NestJS en el backend

**Contexto**: hace falta un framework común para los ocho servicios.
**Decisión**: NestJS en todos.
**Razón**: arquitectura modular con inyección de dependencias, guards,
interceptors y decoradores, que es lo que permite compartir la columna vertebral
en `packages/nest-common`; buena integración con TypeORM, RabbitMQ y Redis.

### ADR-005: Next.js en el frontend

**Contexto**: el marketplace necesita renderizado en servidor (SEO) y el panel
se comporta como una SPA.
**Decisión**: Next.js con App Router, en una sola aplicación.
**Razón**: sirve el marketplace renderizado en servidor, con revalidación, y el
panel como cliente, sin dos frontends.

### ADR-006: Transactional Outbox

**Contexto**: publicar en RabbitMQ después de confirmar la transacción deja una
ventana: si el proceso muere en medio, el cambio queda hecho y el evento no
sale. Publicar antes tiene el problema simétrico.
**Decisión**: los eventos se escriben en `outbox_messages` **dentro de la misma
transacción** que el cambio, y `OutboxRelayWorker` los publica después (7.2).
**Razón**: es la forma de que no haya cambio sin evento ni evento sin cambio sin
transacciones distribuidas. El coste es una tabla por servicio y un worker; a
cambio, los puntos de fidelidad y los avisos al cliente no dependen de que
RabbitMQ esté vivo en ese instante.

### ADR-007: Las invariantes, en la base

**Contexto**: comprobar antes de escribir («¿hay ya una caja abierta?», «¿está
cobrada esta cita?») es un _check-then-act_: dos peticiones concurrentes pueden
pasar las dos.
**Decisión**: cada invariante de ese tipo se sostiene con un **índice único,
casi siempre parcial**, además de la comprobación en código.
**Razón**: la comprobación en código da un mensaje legible; el índice da la
garantía. Son parciales porque la invariante casi nunca es absoluta: una caja
única **abierta**, un cobro único **vivo**. Están enumerados en
[05-BASE-DATOS.md](05-BASE-DATOS.md#12-los-índices-que-sostienen-una-garantía),
y cada uno tiene un test de integración, porque con repositorios simulados no se
puede observar ninguno.

### ADR-008: Las horas de la agenda son de pared, no instantes

**Contexto**: una cita a las 10:00 tiene que seguir siendo a las 10:00 aunque
cambie el horario de verano o el servidor esté en otro huso.
**Decisión**: `date` y `start_time` (`HH:MM`) por separado, sin huso, y el huso
del negocio (`businesses.timezone`) solo cuando hay que convertir a instante.
**Razón**: un `timestamptz` obligaría a reinterpretar la agenda entera si el
negocio cambia de zona, y haría depender del huso del proceso lo que es una
propiedad del local. El coste es una aritmética de horas propia
(`packages/shared-utils/src/intervalos.ts`). Lo guardado es hora de reloj, nunca
por encima de `24:00`; el cálculo interno usa una escala que sí la pasa, y la
conversión ocurre en la frontera con `finExtendido` y `horaDeReloj`. Que un
tramo cruce la medianoche se deduce de que su fin venga antes que su inicio.

### ADR-009: Las imágenes se suben a la app, detrás de un almacén intercambiable

**Contexto**: logo, portada, galería, historia y foto de cada profesional son
imágenes que el negocio no tiene dónde alojar, y una URL tecleada llevaría
cualquier dominio al optimizador de `next/image`.
**Decisión**: las imágenes se suben a core-service (`POST /images`), que las
valida por su contenido, las reencoda a WebP sin metadatos y las guarda en un
`AlmacenDeImagenes`: disco (`MEDIA_DIR`, un volumen) por defecto, o un bucket
compatible con S3 con `MEDIA_DRIVER=s3`. Se sirven en el mismo origen
(`/media/...`, reescrito al gateway) con caché inmutable, y al guardar los
servicios solo aceptan URLs subidas por el propio negocio
(`asegurarImagenPropia`). Las que se reemplazan o se quitan se borran
(`POST /internal/images/descartar`).
**Razón**: reencodar garantiza que lo guardado es solo una imagen y del tamaño
de su uso. Servirlas desde el propio origen deja fuera del optimizador cualquier
host ajeno. El almacén en disco no necesita cuentas externas; el coste es
respaldar el volumen junto a la base ([../DEPLOY.md](../DEPLOY.md)), y pasar a
un bucket es cuestión de configuración porque el resto del sistema solo conoce
claves. Una subida que nunca llega a guardarse queda como archivo suelto,
acotada por el tamaño máximo y el límite de subidas del gateway.

### ADR-010: Una sola versión de Node, exacta y con soporte

**Contexto**: Node solo publica parches de seguridad para sus líneas con
soporte.
**Decisión**: una versión exacta de una línea con soporte: `.nvmrc` (26.12.1)
la fija para desarrollo y CI, las 9 imágenes usan la misma etiqueta
(`node:26.12.1-alpine`) y `engines` en el `package.json` raíz avisa a quien
instale con otra.
**Razón**: una etiqueta flotante (`node:26-alpine`) no deja ver qué versión
corre en producción ni garantiza que dos builds sean iguales. Con la versión
exacta, aplicar un parche es un commit que cambia `.nvmrc` y los Dockerfiles.

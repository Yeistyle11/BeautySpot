# Base de datos

Las **51 tablas** de BeautySpot, repartidas en siete bases de datos —una por
servicio con estado—, tal y como las definen las entidades y las migraciones.
Son 51 contando cada copia de `outbox_messages` (cinco) y `processed_events`
(cuatro); formas distintas de tabla hay 44.

## Cómo leer este documento

La fuente de verdad son las entidades (`*.entity.ts`: casi todas en
`services/*/src/entities/`, las de payment y notification junto a su módulo) y
las migraciones (`services/*/src/migrations/`). **Si este documento las
contradice, el error es de aquí.** Que entidades y migraciones digan lo mismo lo
comprueba cada servicio en `src/test/schema-migrations.int-test.ts`: levanta la
base en blanco sólo con las migraciones y exige que TypeORM no encuentre ninguna
sentencia pendiente frente a las entidades (ver el apartado 13 para lo que ese
comparador no ve).

Los tipos de la columna «Tipo» son los de Postgres. Las columnas `decimal`
llevan además `numericTransformer`, que las convierte a `number` en TypeScript:
el driver devuelve los `numeric` como cadena y sin eso `total + 1` concatenaría.

Los valores de cada catálogo (enum de Postgres o `varchar` con `CHECK`) están en
[13-SCHEMA-BASEDATOS.md](13-SCHEMA-BASEDATOS.md#catálogos); aquí se nombra la
restricción.

---

## 1. Un motor, siete bases

Todas las bases viven en **una sola instancia de PostgreSQL 16**, con un usuario
por servicio que es propietario únicamente de la suya, sin `SUPERUSER` y con el
`CONNECT` revocado a `PUBLIC` (`infra/docker/postgres/init.sh`). Un servicio
comprometido no alcanza los datos de los otros seis.

| Base                      | Servicio     | Tablas |
| ------------------------- | ------------ | ------ |
| `beautyspot_auth`         | auth         | 7      |
| `beautyspot_core`         | core         | 15     |
| `beautyspot_booking`      | booking      | 6      |
| `beautyspot_payment`      | payment      | 8      |
| `beautyspot_notification` | notification | 3      |
| `beautyspot_marketplace`  | marketplace  | 6      |
| `beautyspot_analytics`    | analytics    | 6      |

En desarrollo el motor se publica en el host en el puerto **5433** (no 5432, para
no chocar con un Postgres local) y en los tests de integración en el **5434**
(`docker-compose.test.yml`). Las siete bases se crean solas en el primer arranque
del volumen.

**Ningún servicio consulta la base de otro.** Lo que necesita de fuera lo pide por
las rutas `internal/*` o lo recibe por evento. Por eso hay columnas como
`appointments.client_id` que apuntan a una fila de otra base y **no tienen clave
ajena**: la integridad referencial acaba en el borde del servicio.

---

## 2. Convenciones

### 2.1 Las tres clases base

Casi todas las entidades heredan `id` y las marcas de tiempo de
`packages/database/src/entities/`.

| Clase             | Añade                                    | Cuándo se usa                         |
| ----------------- | ---------------------------------------- | ------------------------------------- |
| `BaseEntity`      | `id`, `created_at`, `updated_at`         | Tablas globales o hijas de otra tabla |
| `TenantEntity`    | lo anterior + `business_id` **indexado** | Todo lo que pertenece a un negocio    |
| `AuditableEntity` | lo anterior + `created_by`, `updated_by` | Sólo `appointments`                   |

- **`id`**: `uuid`, clave primaria. **Lo genera la aplicación** en un
  `@BeforeInsert`, no la base: no hay `DEFAULT uuid_generate_v4()` ni extensión
  que instalar.
- **`created_at` / `updated_at`**: `timestamptz`, nunca `timestamp`. Una columna
  sin huso guarda la hora de pared de quien escribe —Postgres en UTC para los
  valores por defecto, Node en su hora local para el resto— y quien lee después
  no puede saber cuál de las dos era.

No heredan de ninguna y declaran su propia clave: `outbox_messages`,
`processed_events`, `invoice_sequences` y `bloqueos_de_acceso`.

### 2.2 Nombres

Tablas en `snake_case` y plural (`business_hours`, `blocked_slots`), columnas en
`snake_case`. Las propiedades de la entidad van en `camelCase` y el mapeo es
explícito (`@Column({ name: "start_time" })`).

Explícito porque **no hay `namingStrategy` configurada**: una columna sin `name:`
se crea tal cual está escrita la propiedad. Tres columnas están así en
`camelCase` en la base y hay que entrecomillarlas al escribir SQL a mano:
`businesses.businessType`, `businesses.planId` y `appointments.totalAmount`. En
`business_profiles` la equivalente de la primera sí es `business_type`.

Los índices y restricciones que importan llevan nombre propio
(`uq_payments_cita_viva`, `CHK_payments_status`); el resto, el `IDX_<hash>` que
genera TypeORM.

### 2.3 No hay borrado lógico

**No existe `deleted_at` en ninguna tabla.** Dar de baja es poner `active` a
`false`, que es lo que hace el CRUD compartido (`TenantCrudService`). Dos casos
tienen semántica propia, los dos en `clients`: `anonymized_at` (derecho de
supresión ejercido) y `merged_into_id` (ficha fusionada en otra). En ambos la
fila se conserva porque sus citas y sus facturas tienen que seguir cuadrando.

### 2.4 Horas de pared

Las citas, los horarios y los bloqueos **no guardan instantes**. Guardan `date`
(`date`) y `start_time` / `end_time` (`varchar` `HH:MM`), que son hora de pared
del local: una cita de las 10:00 son las 10:00 allí, viva donde viva el servidor.
El huso del negocio (`businesses.timezone`) es lo que convierte eso en un instante
cuando hace falta.

Lo guardado es siempre la hora que marca el reloj, nunca por encima de `24:00`:
un salón que cierra a las 2 de la mañana guarda `02:00`, y una cita de 23:30 que
dura una hora guarda `00:30`. Que eso caiga en el día siguiente **se deduce** de
que la hora de fin venga antes que la de inicio; `24:00` es la excepción que
permite decir «hasta el final del día» sin confundirlo con su principio.

El cálculo interno usa una escala que pasa de `24:00` —esa jornada es
`20:00`–`26:00` y esa cita termina a las `24:30`—, porque así los solapes y los
arrastres se comparan sin casos especiales. La conversión ocurre en la frontera:
`finExtendido` al leer, `horaDeReloj` al escribir (`packages/shared-utils`).

---

## 3. Tablas compartidas

Dos tablas no pertenecen a ningún dominio: las aporta `packages/nest-common` y
cada servicio que las usa las incluye en su propio esquema (en auth y
marketplace, dentro de `InitialSchema`; en el resto, en una migración propia).

### `outbox_messages` — auth, core, booking, payment, marketplace

Evento persistido en la misma transacción que el cambio de negocio, a la espera de
que `OutboxRelayWorker` lo publique en RabbitMQ. Así nunca hay un cambio sin
evento ni un evento sin cambio.

| Columna           | Tipo                          | Nulo | Descripción                                 |
| ----------------- | ----------------------------- | ---- | ------------------------------------------- |
| `id`              | uuid PK                       | no   |                                             |
| `aggregate_type`  | varchar(100)                  | no   | Entidad de origen (`appointment`…)          |
| `aggregate_id`    | varchar(100)                  | no   | Su identificador                            |
| `event_type`      | varchar(200)                  | no   | Routing key (`booking.appointment.created`) |
| `payload`         | jsonb                         | no   | Cuerpo del evento                           |
| `correlation_id`  | varchar(64)                   | sí   | Id de la petición que lo escribió           |
| `status`          | `outbox_messages_status_enum` | no   | `PENDING` al nacer                          |
| `attempts`        | int                           | no   | Intentos de publicación                     |
| `last_error`      | text                          | sí   | Último fallo                                |
| `created_at`      | timestamptz                   | no   |                                             |
| `processed_at`    | timestamptz                   | sí   | Cuándo se publicó                           |
| `next_attempt_at` | timestamptz                   | sí   | Cuándo reintentar tras un fallo             |

Índices, cada uno al servicio de una consulta del relay:

- `idx_outbox_messages_status_created_at (status, created_at)` e
  `idx_outbox_messages_status_next_attempt (status, next_attempt_at)`: reclamar
  lo pendiente y lo que ya toca reintentar.
- `idx_outbox_messages_pendientes_por_agregado (aggregate_id, created_at)`,
  parcial sobre `PENDING`: comprobar si el agregado tiene un evento anterior sin
  publicar, para publicar en orden.
- `idx_outbox_messages_procesados (processed_at)`, parcial sobre `PROCESSED`: la
  purga por retención.

### `processed_events` — core, booking, notification, analytics

Marca de que un handler ya aplicó un evento, para que reintentar la entrega no
duplique el efecto. La clave primaria es **compuesta**, `(event_id, handler)`:
cada handler decide por su cuenta, así que el mismo evento puede estar aplicado
por uno y pendiente por otro.

| Columna        | Tipo            | Nulo | Descripción          |
| -------------- | --------------- | ---- | -------------------- |
| `event_id`     | uuid PK         | no   | `eventId` del evento |
| `handler`      | varchar(200) PK | no   | Quién lo aplicó      |
| `event_type`   | varchar(200)    | no   | Para poder auditar   |
| `processed_at` | timestamptz     | no   |                      |

Índice `idx_processed_events_processed_at`, para la purga por antigüedad.

---

## 4. auth-service — `beautyspot_auth`

### `users`

Cuenta de la plataforma. Es global: **no lleva `business_id`**, porque un usuario
puede trabajar en varios negocios y un cliente final no pertenece a ninguno. Lo
que es maquinaria de la sesión lleva `@Exclude()` y no sale en ninguna respuesta.

| Columna                   | Tipo        | Nulo | Descripción                                        |
| ------------------------- | ----------- | ---- | -------------------------------------------------- |
| `email`                   | varchar UQ  | no   |                                                    |
| `password`                | varchar     | no   | Hash bcrypt                                        |
| `name`                    | varchar     | no   | Nombre completo, en un solo campo                  |
| `phone`, `avatar`         | varchar     | sí   |                                                    |
| `birth_date`              | date        | sí   | Se copia a las fichas de cliente de la cuenta      |
| `email_verified`          | boolean     | no   | `false` al registrarse; el login lo exige          |
| `active`                  | boolean     | no   |                                                    |
| `current_business_id`     | uuid        | sí   | Negocio con el que trabaja ahora                   |
| `token_version`           | int         | no   | Al subir, invalida los JWT ya emitidos             |
| `failed_login_attempts`   | int         | no   | Fallos de contraseña seguidos                      |
| `locked_until`            | timestamptz | sí   | Hasta cuándo la cuenta no admite intentos          |
| `lockout_count`           | int         | no   | Bloqueos encadenados; cada uno alarga el siguiente |
| `ultimo_aviso_de_bloqueo` | timestamptz | sí   | Último aviso al titular; espacia los avisos        |

`token_version` vive también en Redis (`TokenVersionStore`), que es lo que
consultan los servicios: la columna es el respaldo duradero.

### `bloqueos_de_acceso`

Fallos de contraseña de una cuenta **desde una IP** y su bloqueo, con clave
primaria compuesta `(user_id, ip)`: `fallos`, `bloqueos` (cada uno dobla la
espera del siguiente), `bloqueado_hasta` y `updated_at`.
`CHK_bloqueos_de_acceso_contadores` impide contadores negativos y la FK a `users`
borra en cascada.

### `memberships`

Vínculo usuario–negocio con su rol. `TenantEntity`, y **único por
`(user_id, business_id)`**.

| Columna       | Tipo                    | Nulo | Descripción          |
| ------------- | ----------------------- | ---- | -------------------- |
| `user_id`     | uuid                    | no   | FK a `users`         |
| `role`        | `memberships_role_enum` | no   | `CLIENT` por defecto |
| `active`      | boolean                 | no   |                      |
| `invited_by`  | uuid                    | sí   | Quién invitó         |
| `accepted_at` | timestamptz             | sí   | Cuándo aceptó        |

### `password_resets` y `email_verifications`

Misma forma las dos: **guardan el hash del token, no el token**, con vencimiento y
marca de un solo uso. Índice por `user_id` en cada una
(`idx_password_resets_usuario`, `idx_email_verifications_usuario`).

| Columna      | Tipo        | Nulo | Descripción                     |
| ------------ | ----------- | ---- | ------------------------------- |
| `user_id`    | uuid        | no   | FK a `users`                    |
| `token_hash` | varchar UQ  | no   | El token sólo lo tuvo el correo |
| `expires_at` | timestamptz | no   |                                 |
| `used_at`    | timestamptz | sí   | Al canjearlo                    |

### `audit_logs`

Quién hizo qué sobre qué, con el contexto de la petición: `user_id`, `action`,
`entity`, `entity_id`, `changes` (jsonb), `ip`, `user_agent`. Índice
`idx_audit_logs_creado (created_at)`, para la purga por antigüedad.

### `outbox_messages`

Ver el apartado 3.

---

## 5. core-service — `beautyspot_core`

El servicio más grande: el negocio y todo lo que cuelga de él.

### `businesses`

La raíz del tenant. Es `BaseEntity`, no `TenantEntity`: ella _es_ el negocio.

| Columna                               | Tipo           | Nulo | Descripción                                                 |
| ------------------------------------- | -------------- | ---- | ----------------------------------------------------------- |
| `slug`                                | varchar UQ     | no   |                                                             |
| `name`, `description`                 | varchar / text | —    |                                                             |
| `logo`, `cover_image`                 | varchar        | sí   |                                                             |
| `phone`, `email`, `website`           | varchar        | sí   |                                                             |
| `address`, `city`, `state`, `country` | varchar        | sí   |                                                             |
| `latitude`, `longitude`               | decimal(10,7)  | sí   |                                                             |
| `timezone`                            | varchar        | no   | `America/Bogota`; convierte las horas de pared en instantes |
| `currency`                            | varchar        | no   | `COP`                                                       |
| `locale`                              | varchar        | no   | `es-CO`                                                     |
| `businessType`                        | varchar        | no   | `BELLEZA`; elige la plantilla con la que nace el negocio    |
| `active`, `verified`                  | boolean        | no   |                                                             |
| `planId`                              | varchar        | sí   |                                                             |

### `branches`

Sede física. `TenantEntity` más `name`, dirección (`address`, `city`, `state`,
`country`), `latitude`/`longitude`, `phone` y `active`.

### `professionals`

| Columna                | Tipo         | Nulo | Descripción                               |
| ---------------------- | ------------ | ---- | ----------------------------------------- |
| `branch_id`            | uuid         | sí   | FK a `branches`                           |
| `user_id`              | uuid         | sí   | Cuenta vinculada, si la tiene (otra base) |
| `name`, `photo`, `bio` | varchar/text | —    |                                           |
| `category`             | varchar      | sí   | Nombre de la categoría, el que se muestra |
| `category_id`          | uuid         | sí   | FK a `professional_categories`            |
| `specialties`          | simple-array | no   | Lista separada por comas en una columna   |
| `years_exp`            | int          | no   |                                           |
| `rating`               | decimal(3,2) | no   | Media calculada                           |
| `total_reviews`        | int          | no   |                                           |
| `portfolio`            | jsonb        | sí   | `{ image, title?, description? }[]`       |
| `active`               | boolean      | no   |                                           |

Índices `(business_id, active)` y los parciales `idx_professionals_sede
(branch_id)` e `idx_professionals_categoria (category_id)`, sobre las filas que
tienen valor.

### `services`

| Columna               | Tipo          | Nulo | Descripción                                     |
| --------------------- | ------------- | ---- | ----------------------------------------------- |
| `name`, `description` | varchar/text  | no   |                                                 |
| `price`               | decimal(10,2) | no   |                                                 |
| `duration`            | int           | no   | Minutos que la clienta pasa en el salón         |
| `procesado_desde`     | int           | sí   | Minuto en que el profesional queda libre        |
| `procesado_minutos`   | int           | sí   | Cuánto dura esa ventana                         |
| `buffer_despues`      | int           | no   | Limpieza posterior: ocupado sin cliente delante |
| `category`            | varchar       | no   | Nombre de la categoría, el que se muestra       |
| `category_id`         | uuid          | sí   | FK a `service_categories`; por él filtra        |
| `image`               | varchar       | sí   |                                                 |
| `active`              | boolean       | no   |                                                 |

Dos `CHECK` sostienen la ventana de procesado, que es de donde sale poder anidar
una cita dentro de otra:

- `CHK_procesado_pareja`: los dos nulos o los dos con valor.
- `CHK_procesado_cabe`: `procesado_desde + procesado_minutos <= duration`.

Índices `(business_id, category)`, `(business_id, active)` e
`idx_services_categoria (category_id)`, parcial sobre las filas con categoría.

### `professional_services`

Qué presta cada profesional, con precio y duración propios opcionales
(`custom_price`, `custom_duration`). Único por `(professional_id, service_id)`,
con índice `idx_professional_services_servicio (service_id)`; la FK a
`professionals` va con `ON DELETE CASCADE`.

### `clients`

La ficha del cliente **es del negocio**: quien reserva en dos sitios tiene dos
fichas, unidas sólo por `user_id`.

| Columna                        | Tipo         | Nulo | Descripción                                 |
| ------------------------------ | ------------ | ---- | ------------------------------------------- |
| `user_id`                      | uuid         | sí   | Cuenta, si reservó registrado               |
| `name`                         | varchar      | no   | Nombre completo, en un solo campo           |
| `email`, `phone`               | varchar      | sí   | Normalizados antes de guardar               |
| `documento`                    | varchar      | sí   | Identifica al receptor en la factura        |
| `notes`                        | text         | sí   |                                             |
| `birth_date`                   | date         | sí   | De aquí sale la felicitación de cumpleaños  |
| `birthday_greeted_year`        | smallint     | sí   | Año en que ya se felicitó                   |
| `loyalty_points`               | int          | no   | Saldo de fidelidad                          |
| `no_show_count`                | int          | no   | Citas a las que no se presentó              |
| `tags`                         | simple-array | sí   |                                             |
| `ficha`                        | jsonb        | sí   | Valores de los campos configurables, por id |
| `active`                       | boolean      | no   |                                             |
| `anonymized_at`                | timestamptz  | sí   | Derecho de supresión ejercido               |
| `merged_into_id`               | uuid         | sí   | Ficha en la que se fusionó esta             |
| `merged_at`                    | timestamptz  | sí   | Cuándo                                      |
| `alias_emails`, `alias_phones` | simple-array | sí   | Contactos heredados de fichas absorbidas    |

`ficha` va en jsonb porque los campos los decide cada negocio y cambian sin
migrar el esquema. Los alias entran en el cotejo de duplicados, de modo que una
reserva hecha con un contacto viejo cae en la ficha superviviente.

`CHK_clients_loyalty_points` impide un saldo negativo.
`uq_clients_email_por_negocio (business_id, email)` y
`uq_clients_telefono_por_negocio (business_id, phone)` son **únicos y
parciales**, fuera el nulo y la cadena vacía (el invitado sin contacto): una
persona, una ficha, aunque dos altas lleguen a la vez. Son también los que
sirven la búsqueda por correo o teléfono. Además: `idx_clients_negocio_usuario
(business_id, user_id)`, `idx_clients_usuario (user_id)` —la ruta interna
consulta sin negocio— e `idx_clients_fusionadas (merged_into_id)`, parcial.

Otros cuatro son **de expresión**, así que `@Index` no sabe declararlos y viven
sólo en la migración: en desarrollo no existen, lo que cambia el plan y no el
resultado. `idx_clients_dia_de_cumpleanos` indexa `(EXTRACT(MONTH FROM
birth_date), EXTRACT(DAY FROM birth_date))` —que es como filtra el sondeo— y es
parcial sobre las fichas vivas con fecha. `idx_clients_nombre_texto`,
`idx_clients_correo_texto` e `idx_clients_telefono_texto` son GIN de trigramas
sobre la misma expresión sin tildes con la que compara el listado del panel; la
migración que los crea instala la extensión `pg_trgm`.

### `canjes_de_puntos`

Puntos de fidelidad que un intento de cobro descuenta a un cliente: `client_id`,
`solicitud_id`, `puntos` y `estado` (`CHK_canjes_de_puntos_estado`). Nace
`RESERVADO` —descontados del saldo, el cobro aún no consta—, pasa a
`CONFIRMADO` cuando el cobro se registra o a `DEVUELTO` si no llega.

`uq_canjes_de_puntos_solicitud (business_id, solicitud_id)` hace que repetir la
petición no descuente dos veces. `idx_canjes_de_puntos_reservados (created_at)`,
parcial sobre `RESERVADO`, es lo que recorre el barrido que devuelve los canjes
huérfanos.

### `campos_de_ficha`

Los campos que un negocio añade a la ficha: `etiqueta`, `tipo`
(`CHK_campos_de_ficha_tipo`), `opciones` (jsonb), `obligatorio`, `orden`,
`service_ids` (jsonb; vacío = a todo cliente) y `active`. Índice
`(business_id, active)`.

`service_ids` es una lista y no una tabla puente a propósito: sin clave ajena, el
id de un servicio borrado deja de emparejar y ya está.

### `business_hours`

Horario de apertura por día: `branch_id` (nulo = todo el negocio),
`day_of_week` (0–6), `open_time`, `close_time` y `active`. Un `close_time`
anterior a `open_time` es una jornada que cruza la medianoche (ver 2.4).

### `business_config`

Ajustes sin columnas propias, guardados como pares clave–valor: `key` (varchar) y
`value` (jsonb), únicos por `(business_id, key)`. Las claves en uso son
`facturacion`, `reservas` y `fidelizacion`.

### `business_special_days`

El día que no sigue al horario de la semana: un festivo, unas vacaciones o una
jornada reducida. `branch_id` (nulo = todo el negocio), el rango `start_date`–
`end_date` con `CHK_special_days_rango` exigiendo que no vaya al revés,
`closed` —si es `false` valen `open_time` y `close_time`— y `motivo`. Índice
`idx_special_days_negocio_rango (business_id, start_date, end_date)`, que es como
lo consulta la agenda.

### `professional_categories` y `service_categories`

Misma forma: `name`, `description`, `icon`, `color`, `sort_order`, `active`, con
índice `(business_id, active)`.

### `outbox_messages`, `processed_events`

Ver el apartado 3.

---

## 6. booking-service — `beautyspot_booking`

### `appointments`

La entidad central. Es la única `AuditableEntity` del proyecto, así que además de
`business_id` lleva `created_by` y `updated_by`.

| Columna                  | Tipo                       | Nulo | Descripción                                     |
| ------------------------ | -------------------------- | ---- | ----------------------------------------------- |
| `branch_id`              | uuid                       | sí   | Sede                                            |
| `client_id`              | uuid                       | no   | Ficha en core                                   |
| `professional_id`        | uuid                       | no   | Titular de la cita                              |
| `date`                   | date                       | no   | Día, hora de pared del local                    |
| `start_time`, `end_time` | varchar `HH:MM`            | no   | Previstas                                       |
| `status`                 | `appointments_status_enum` | no   | `PENDING` al nacer                              |
| `notes`                  | varchar                    | sí   |                                                 |
| `cancel_reason`          | varchar                    | sí   | Nota libre de quien cancela                     |
| `cancel_reason_type`     | varchar                    | sí   | Motivo tipificado                               |
| `cancelled_by`           | uuid                       | sí   |                                                 |
| `cancelled_at`           | timestamptz                | sí   |                                                 |
| `points_earned`          | int                        | no   | Puntos que generó al atenderse                  |
| `totalAmount`            | decimal(10,2)              | no   | Calculado con el catálogo, no con lo que llegue |
| `ocupado_hasta`          | varchar `HH:MM`            | sí   | `end_time` más la limpieza del último servicio  |
| `started_at`             | timestamptz                | sí   | Cuándo empezó **de verdad**                     |
| `completed_at`           | timestamptz                | sí   | Cuándo terminó de verdad                        |
| `reminder_24h_sent_at`   | timestamptz                | sí   | Marca del aviso; evita repetirlo                |
| `reminder_1h_sent_at`    | timestamptz                | sí   | Íd.                                             |

La diferencia entre `started_at`/`completed_at` y `start_time`/`end_time` es lo
que dice si la duración estimada de un servicio se ajusta a la realidad.
`CHK_appointments_cancel_reason_type` acota el motivo tipificado (o nulo).

Índices:

- `(business_id, date)`, `(professional_id, date)` y
  `(business_id, professional_id, date, start_time)`: agenda y solapes.
- `idx_appointments_cliente_fecha (client_id, date)`: las citas de un cliente.
- `idx_appointments_negocio_estado (business_id, status)`.
- `idx_appointments_abiertas (business_id, date, start_time)`, parcial sobre
  `PENDING`/`CONFIRMED`: contadores de vencidas y de pestañas sin recorrer el
  historial.
- `idx_appointments_recordatorios (date)`, parcial sobre `PENDING`/`CONFIRMED`
  con algún recordatorio sin enviar: el worker busca por fecha sin acotar por
  negocio, así que ninguno de los otros le sirve.

### `appointment_services`

Los servicios de la cita, **con su precio y su duración congelados al reservar**:
que el catálogo suba mañana no reescribe lo que se acordó.

| Columna             | Tipo          | Nulo | Descripción                                  |
| ------------------- | ------------- | ---- | -------------------------------------------- |
| `appointment_id`    | uuid          | no   | FK, `ON DELETE CASCADE`                      |
| `service_id`        | uuid          | no   |                                              |
| `service_name`      | varchar       | no   | Congelado también                            |
| `price`             | decimal(10,2) | no   |                                              |
| `duration`          | int           | no   |                                              |
| `orden`             | int           | no   | Posición; de ahí sale su hora de inicio      |
| `procesado_desde`   | int           | sí   | Congelados del servicio                      |
| `procesado_minutos` | int           | sí   |                                              |
| `buffer_despues`    | int           | no   |                                              |
| `professional_id`   | uuid          | sí   | Quién atiende **esta línea**; nulo = titular |

Único por `(appointment_id, service_id)`. `professional_id` por línea es lo que
permite encadenar lavado + color + peinado con tres personas distintas.

### `availabilities`

Jornada recurrente de un profesional: `professional_id`, `day_of_week`,
`start_time`, `end_time`, `active`. Índice
`(business_id, professional_id, day_of_week)`. Un `end_time` anterior a
`start_time` cruza la medianoche (ver 2.4).

### `blocked_slots`

Bloqueo puntual que impide reservar: `professional_id`, `date`, `start_time`,
`end_time`, `reason` y `serie_id`.

Las repeticiones **se materializan como filas sueltas**, una por día, en vez de
guardar la regla: el cálculo de disponibilidad ya lee fechas concretas y no tiene
que aprender a expandir nada. `serie_id` es lo único que las mantiene unidas, para
poder levantar la serie entera de una vez. Índices
`(business_id, professional_id, date)` e `idx_blocked_slots_serie (serie_id)`.

### `outbox_messages`, `processed_events`

Ver el apartado 3.

---

## 7. payment-service — `beautyspot_payment`

Los catálogos de payment (método, estado, tipo de movimiento) son `varchar` con
`CHECK`, no enums de Postgres.

### `payments`

| Columna                  | Tipo               | Nulo | Descripción                                   |
| ------------------------ | ------------------ | ---- | --------------------------------------------- |
| `solicitud_id`           | uuid               | sí   | Intento de cobro; lo pone el formulario       |
| `branch_id`              | uuid               | sí   | Sede; nulo en negocios de un solo local       |
| `appointment_id`         | uuid               | sí   | Cita cobrada, si la hay                       |
| `client_id`              | uuid               | no   |                                               |
| `amount`                 | decimal(10,2)      | no   | Lo que se cobró                               |
| `method`                 | varchar            | no   | Medio, o `MIXED` si se repartió entre varios  |
| `status`                 | varchar            | no   | `COMPLETED` por defecto                       |
| `puntos_usados`          | int                | no   | Puntos de fidelidad gastados                  |
| `descuento`              | decimal(10,2)      | no   | Lo que rebajaron esos puntos                  |
| `descuento_comercial`    | decimal(10,2)      | no   | Rebaja que concede el negocio                 |
| `motivo_descuento`       | text               | sí   | Su motivo                                     |
| `propina`                | decimal(10,2)      | no   | No es ingreso: ni suma a ventas ni se factura |
| `propina_profesional_id` | uuid               | sí   | A quién va; falta en los cobros sin cita      |
| `reference`              | varchar            | sí   |                                               |
| `notes`                  | text               | sí   |                                               |
| `registered_by`          | uuid               | sí   |                                               |
| `edited_at`, `edited_by` | timestamptz / uuid | sí   | Corrección mientras la caja sigue abierta     |
| `edit_reason`            | text               | sí   |                                               |
| `refunded_at`            | timestamptz        | sí   |                                               |
| `refund_amount`          | decimal(10,2)      | sí   | Total devuelto, acumulado                     |
| `refund_reason`          | text               | sí   |                                               |
| `refunded_by`            | varchar(100)       | sí   |                                               |

Se guardan `puntos_usados` **y** `descuento`: el valor del punto puede cambiar, y
una vez cobrado hay que poder explicar el importe con los números de entonces.
Con la caja cerrada un cobro no se corrige: se devuelve.

Restricciones:

- `CHK_payments_method` (los medios más `MIXED`), `CHK_payments_status` y
  `CHK_payments_importes` (`amount` y `propina` no negativos; lo devuelto va en
  `refund_amount`).
- `uq_payments_cita_viva (business_id, appointment_id)`, **único y parcial** con
  `appointment_id IS NOT NULL AND status IN ('PENDING','COMPLETED','PARTIALLY_REFUNDED')`:
  impide cobrar dos veces la misma cita; anular un cobro deja volver a cobrar, y
  uno devuelto en parte sigue vivo por el resto.
- `uq_payments_solicitud (business_id, solicitud_id)`, único y parcial sobre las
  filas con solicitud: un cobro enviado dos veces se guarda una.
- Índices `(business_id, created_at)` e `idx_payments_cliente (client_id)`.

Cada devolución suma a `refund_amount`: mientras no cubra `amount` el cobro queda
`PARTIALLY_REFUNDED` y admite más; al cubrirlo, `REFUNDED`. `refund_reason`,
`refunded_at` y `refunded_by` son los de la última.

### `payment_splits`

Lo que se pagó por cada medio dentro de un cobro: `payment_id`, `method` y
`amount`. Las líneas suman `amount` más `propina` del cobro, y un cobro de un
solo medio también guarda la suya, para que la caja lea de una sola vía.
`CHK_payment_splits_method` deja fuera `MIXED`, que describe el cobro entero y no
una línea. La FK `FK_payment_splits_cobro` borra en cascada; índice
`idx_payment_splits_cobro (payment_id)`.

### `invoices`

| Columna      | Tipo          | Nulo | Descripción                                 |
| ------------ | ------------- | ---- | ------------------------------------------- |
| `client_id`  | uuid          | no   |                                             |
| `payment_id` | uuid          | sí   | Cobro del que salió; nulo si se hizo a mano |
| `number`     | varchar       | no   | `{serie}-{año}-{correlativo de 6 cifras}`   |
| `date`       | date          | no   |                                             |
| `due_date`   | date          | no   |                                             |
| `subtotal`   | decimal(10,2) | no   | Suma de las líneas, sin impuesto            |
| `tax_rate`   | decimal(5,4)  | no   | Tipo **congelado al emitir**                |
| `tax`        | decimal(10,2) | no   |                                             |
| `total`      | decimal(10,2) | no   | `subtotal` + `tax`                          |
| `status`     | varchar       | no   | `DRAFT` por defecto (`CHK_invoices_status`) |
| `notes`      | text          | sí   |                                             |

`tax_rate` se congela porque el IVA cambia por ley y una factura de hoy no puede
reimprimirse mañana con el tipo nuevo. El número es único por
**`(business_id, number)`**, no globalmente: cada negocio lleva su propia serie.
`uq_invoices_cobro (payment_id)`, parcial sobre las no `CANCELLED`, factura cada
cobro una sola vez; anular la factura deja emitirla de nuevo. Índice
`idx_invoices_cliente (client_id)`.

### `invoice_items`

`invoice_id`, `description`, `quantity`, `unit_price`, `total`, con índice
`idx_invoice_items_factura`. La relación desde `invoices` va con
`cascade: ["insert"]`: las líneas se insertan con la factura, dentro de la
transacción que reserva el número.

### `invoice_sequences`

Último número emitido, con **clave primaria compuesta `(business_id, serie, year)`**
y una columna `last_number`. El siguiente se reserva con un
`INSERT … ON CONFLICT DO UPDATE … RETURNING` atómico, que es lo que evita que dos
facturas simultáneas se lleven el mismo número.

### `cash_sessions`

| Columna          | Tipo          | Nulo | Descripción                                |
| ---------------- | ------------- | ---- | ------------------------------------------ |
| `branch_id`      | uuid          | sí   | Sede de la caja                            |
| `opened_by`      | uuid          | no   |                                            |
| `closed_by`      | uuid          | sí   |                                            |
| `opening_amount` | decimal(10,2) | no   | Saldo inicial                              |
| `closing_amount` | decimal(10,2) | sí   | Lo contado al cerrar                       |
| `expected_total` | decimal(10,2) | sí   | Apertura + entradas − salidas              |
| `difference`     | decimal(10,2) | sí   | Sobrante en positivo, faltante en negativo |
| `opened_at`      | timestamptz   | no   |                                            |
| `closed_at`      | timestamptz   | sí   | Nulo mientras la caja siga abierta         |
| `notes`          | text          | sí   |                                            |

**Una caja abierta por sede**, garantizado por dos índices únicos parciales y no
sólo por la comprobación del servicio, que es un check-then-act:

- `uq_cash_sessions_open_per_branch (business_id, branch_id) WHERE closed_at IS NULL AND branch_id IS NOT NULL`
- `uq_cash_sessions_open_per_business (business_id) WHERE closed_at IS NULL AND branch_id IS NULL`, que cubre las cajas sin sede.

### `cash_movements`

`cash_session_id`, `type` (`CHK_cash_movements_type`), `amount`, `concept`,
`method` (`CHK_cash_movements_method`; nulo en los movimientos anotados a mano),
`payment_id` y `registered_by`. Índices `idx_cash_movements_sesion
(cash_session_id)` e `idx_cash_movements_cobro (payment_id)`, parcial.

La caja registra **todos** los métodos de pago como movimiento, porque el cierre Z
los desglosa; pero sólo el efectivo cuenta para `expected_total`, que es contra lo
único que tiene sentido descuadrar.

### `outbox_messages`

Ver el apartado 3.

---

## 8. notification-service — `beautyspot_notification`

### `notifications`

`TenantEntity` con `user_id`, `type` (`notifications_type_enum`), `channel`
(`notifications_channel_enum`), `title`, `message`, `data` (jsonb), `read` y
`sent_at`.

Índices `idx_notifications_usuario_fecha (user_id, created_at)` e
`idx_notifications_usuario_leida (user_id, read)` —el listado y el contador de
no leídas son siempre por usuario— e `idx_notifications_creada (created_at)`,
para la purga por antigüedad.

### `notification_preferences`

`TenantEntity` con `user_id`, `type`, `channel` (los dos `varchar`) y `enabled`.
`uq_notification_preferences (business_id, user_id, type, channel)` es único:
dos filas harían ambigua la lectura. Sin fila, se recibe: la ausencia es «nadie
ha configurado nada», no «no quiere».

### `processed_events`

Ver el apartado 3.

---

## 9. marketplace-service — `beautyspot_marketplace`

### `business_profiles`

Escaparate público del negocio, **sincronizado desde core por evento**: duplica
nombre, descripción, logo, portada, contacto, dirección, coordenadas (`lat`,
`lng`) y `business_type` a propósito, para que el marketplace se pinte sin llamar
a core.

Además del reflejo, los campos del perfil inmersivo: `tagline` (80),
`story_title` (100), `story_text`, `story_image`, `founded_year`, `founders`,
`social_links` (jsonb), `section_config` (jsonb), `gallery_images` (jsonb),
`is_published`, `published_at` y `profile_completeness`. Métricas: `rating`,
`total_reviews`. `published_at` es la primera vez que el perfil llegó al
escaparate, que es lo que mide «Recién llegados»; `created_at` no sirve porque
la fila nace con el borrador.

`slug` es único, y `uq_business_profiles_negocio (business_id)` también: un
escaparate por negocio. Índices `(active, is_published)`, `(city)` e
`idx_business_profiles_publicacion (published_at)`, parcial sobre los
publicados.

### `professional_profiles`

Igual: reflejo de core (`professional_id`, `name`, `photo`, `bio`, `specialties`,
`years_exp`) más lo que añade el negocio (`tagline`, `portfolio` jsonb,
`social_instagram`, `slug` único y opcional, `visible_on_profile`), `active` y
las métricas calculadas. `uq_professional_profiles_profesional (business_id,
professional_id)`: un perfil por profesional, que los eventos de core crean y
actualizan.

Los textos por los que busca el marketplace (nombre, descripción, ciudad y lema
del negocio; nombre, bio y especialidades del profesional) llevan siete índices
GIN de trigramas de expresión (`idx_business_profiles_*_texto`,
`idx_professional_profiles_*_texto`) sobre la misma normalización sin tildes que
aplica la consulta. Como los de `clients`, viven sólo en la migración.

### `reviews`

| Columna             | Tipo        | Nulo | Descripción                |
| ------------------- | ----------- | ---- | -------------------------- |
| `appointment_id`    | uuid        | sí   | Cita reseñada              |
| `client_id`         | uuid        | no   | Indexado                   |
| `professional_id`   | uuid        | sí   |                            |
| `rating`            | int         | no   | 1–5 (`CHK_reviews_rating`) |
| `comment`           | text        | sí   |                            |
| `response`          | text        | sí   | Respuesta del negocio      |
| `responded_at`      | timestamptz | sí   |                            |
| `edited_at`         | timestamptz | sí   | Última edición del autor   |
| `service_name`      | varchar     | sí   | Enriquecido al crear       |
| `professional_name` | varchar     | sí   | Íd.                        |
| `photos`            | jsonb       | sí   |                            |
| `is_verified`       | boolean     | no   | Nace de una cita atendida  |
| `helpful_count`     | int         | no   |                            |
| `status`            | varchar     | no   | `PUBLICADA` por defecto    |
| `report_count`      | int         | no   |                            |

`idx_reviews_cita (appointment_id)` es **único**: una reseña por cita, y
garantizado por la base, porque con un índice no único dos altas simultáneas
pasan las dos la comprobación previa. `idx_reviews_negocio_fecha
(business_id, created_at)` sostiene el listado, que ordena siempre por fecha, e
`idx_reviews_profesional (professional_id)` el filtro por profesional y el
recálculo de su nota. `CHK_reviews_status` acota el estado; una reseña `OCULTA`
deja de contar en la media.

### `review_helpful` y `review_reports`

Voto de «útil» y denuncia, **únicos por `(review_id, user_id)`** los dos: un voto
y una denuncia por persona. La denuncia añade `reason`
(`CHK_review_reports_reason`) y `detalle`, con índice por `review_id`.

### `outbox_messages`

Ver el apartado 3.

---

## 10. analytics-service — `beautyspot_analytics`

Cinco tablas de agregados, todas `TenantEntity` y todas con un índice **único**
sobre su grano: es lo que permite que los incrementos sean un upsert atómico en
SQL y no un read-modify-write que dos eventos concurrentes se pisen.

| Tabla                  | Grano (único)                          | Columnas propias                                                                                                                                                |
| ---------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `daily_metrics`        | `(business_id, date)`                  | `total_appointments`, `completed_appointments`, `cancelled_appointments`, `no_show_appointments`, `total_revenue`, `ventas`, `new_clients`, `returning_clients` |
| `professional_metrics` | `(business_id, professional_id, date)` | `appointments`, `revenue`, `rating`, `avg_service_time`                                                                                                         |
| `client_metrics`       | `(business_id, client_id)`             | `primera_visita`, `ultima_visita`, `visitas`, `gasto`                                                                                                           |
| `service_metrics`      | `(business_id, service_id, date)`      | `service_name`, `veces`, `ingresos`, `minutos`                                                                                                                  |
| `capacity_daily`       | `(business_id, professional_id, date)` | `minutos_disponibles`, `minutos_vendidos`                                                                                                                       |

`ventas` es el número de cobros del día, del que salen los ingresos y por el que
se divide el ticket medio.

`professional_metrics`, `service_metrics` y `capacity_daily` llevan además un
índice `(business_id, date)`: con el id del profesional o del servicio en medio,
el índice único no permite acotar por rango de fechas, que es justo como
consultan los reportes.

`client_metrics` no tiene `date` porque es historial acumulado, no una serie: de
`primera_visita`, `ultima_visita` y `visitas` salen la tasa de retorno y la
frecuencia.

`capacity_daily` es el denominador de la ocupación de agenda: los minutos
vendidos los suma cada cita, y los disponibles los materializa cada hora un
worker que los pide a booking.

### `processed_events`

Ver el apartado 3. Aquí es especialmente necesaria: reprocesar un evento sin ella
volvería a incrementar los contadores.

---

## 11. Multi-tenancy

Tenancy **lógica** (ADR-002): las tablas de negocio llevan `business_id` y se
filtran por él. No hay esquema ni base por tenant.

El aislamiento **no lo pide el cliente**: el gateway lee el negocio del JWT y lo
inyecta como cabecera `x-business-id`; `BusinessScopeGuard` y el decorador
`@BusinessId()` lo aplican en el servicio. Un cliente no puede falsificarlo.

Se salen de esto, y por eso llevan `@SkipBusinessScope()`, las rutas cuyo sujeto
es el usuario y no el negocio: el perfil propio, las citas del cliente, sus
facturas y sus notificaciones. Ahí el filtro es `user_id`.

| Alcance     | Tablas                                                                                                                                   |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Global      | `users`, `bloqueos_de_acceso`, `password_resets`, `email_verifications`, `audit_logs`                                                    |
| Del negocio | Todas las `TenantEntity`                                                                                                                 |
| Hijas       | `professional_services`, `appointment_services`, `payment_splits`, `invoice_items`, `cash_movements`, `review_helpful`, `review_reports` |
| Sin tenant  | `outbox_messages`, `processed_events`                                                                                                    |

Las hijas no llevan `business_id`: lo heredan de su fila padre, que sí lo lleva.
`invoice_sequences` lo tiene en la clave primaria y `businesses` _es_ el tenant.

---

## 12. Los índices que sostienen una garantía

La mayoría de los índices son de rendimiento. Estos son **correctitud**: sin
ellos el sistema admite un estado imposible, y la comprobación en código no basta
porque leer y escribir son dos pasos.

| Índice                                                            | Tabla                      | Qué impide                                   |
| ----------------------------------------------------------------- | -------------------------- | -------------------------------------------- |
| `uq_cash_sessions_open_per_branch`                                | `cash_sessions`            | Dos cajas abiertas en la misma sede          |
| `uq_cash_sessions_open_per_business`                              | `cash_sessions`            | Íd. en las cajas sin sede                    |
| `uq_payments_cita_viva`                                           | `payments`                 | Cobrar dos veces la misma cita               |
| `uq_payments_solicitud`                                           | `payments`                 | Guardar dos veces el mismo envío             |
| `(business_id, number)` único                                     | `invoices`                 | Dos facturas con el mismo número             |
| `uq_invoices_cobro`                                               | `invoices`                 | Facturar dos veces el mismo cobro            |
| `uq_canjes_de_puntos_solicitud`                                   | `canjes_de_puntos`         | Descontar dos veces los puntos de un cobro   |
| `uq_clients_email_por_negocio`, `uq_clients_telefono_por_negocio` | `clients`                  | Dos fichas de la misma persona en un negocio |
| `idx_reviews_cita` único                                          | `reviews`                  | Dos reseñas de la misma cita                 |
| `uq_business_profiles_negocio`                                    | `business_profiles`        | Dos escaparates del mismo negocio            |
| `uq_professional_profiles_profesional`                            | `professional_profiles`    | Dos perfiles del mismo profesional           |
| `uq_notification_preferences`                                     | `notification_preferences` | Dos preferencias contradictorias             |
| Únicos de grano                                                   | analytics                  | Que un upsert duplique la fila del día       |

Ninguno se puede comprobar con un test unitario, porque los repositorios
simulados devuelven lo que se les pasó: sólo un Postgres real (`*.int-test.ts`)
los pone a prueba.

---

## 13. Migraciones

Migraciones de **TypeORM**, una carpeta por servicio
(`services/<servicio>/src/migrations/`), con los scripts de su `package.json`:

```bash
cd services/booking-service
npm run migration:generate -- src/migrations/NombreDeLaMigracion
npm run migration:run       # ts-node, desarrollo
npm run migration:revert
```

En producción se aplican dentro de la imagen con `npm run migration:run:dist`
(el `dist/data-source.js` compilado, con `node` a secas: las imágenes no llevan
devDependencies). Procedimiento en [../DEPLOY.md](../DEPLOY.md).

El fichero se llama `{timestamp}-{NombreEnPascalCase}.ts` y su clase
`{NombreEnPascalCase}{timestamp}`. Los timestamps no son fechas: son
correlativos a partir de `1700000000000`, uno por migración dentro de cada
servicio.
TypeORM aplica por ese orden, así que una nueva lleva el de la última de su
servicio más uno.

**El comportamiento cambia según el entorno**
(`packages/database/src/config/typeorm.config.ts`):

| Entorno            | `synchronize` | Migraciones                             |
| ------------------ | ------------- | --------------------------------------- |
| Desarrollo y tests | **activado**  | No se ejecutan (`migrationsRun: false`) |
| Producción         | forzado off   | Se aplican a mano en el despliegue      |

La trampa: **un cambio de entidad funciona en local sin escribir migración**,
porque `synchronize` lo aplica solo, y a producción no llega.
`schema-migrations.int-test.ts` es lo que convierte ese olvido en un fallo de CI
en lugar de un fallo de despliegue. Su comparador, eso sí, no ve los predicados
de los índices parciales ni los `CHECK`: en core, booking, payment y marketplace
el mismo fichero los comprueba aparte, insertando filas que deben fallar.

De ahí salen tres reglas:

1. **Un índice o un `CHECK` nuevo va en dos sitios**: el decorador de la entidad
   (`@Index`, `@Check`), que es lo que crea `synchronize`, y la migración, que es
   lo que llega a producción.
2. **Con el mismo nombre en ambos.** Si la migración lo llama
   `idx_blocked_slots_serie` y la entidad no lo nombra, TypeORM espera un
   `IDX_<hash>`, no reconoce el de la migración y lo da por pendiente.
3. **Los índices de expresión van sólo en la migración**, porque `@Index` no sabe
   declararlos: en desarrollo no existen.

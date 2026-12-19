# Esquema SQL

Lo que hace falta para escribir SQL a mano contra las bases de BeautySpot: cómo
obtener el DDL real, los catálogos con su nombre y sus valores exactos, y qué hay
en una base recién creada.

> **El DDL no se copia en este documento.** Las migraciones de cada servicio
> (`services/*/src/migrations/`) **son** el SQL, y son ejecutables; una copia
> aquí sería una segunda fuente de verdad que nadie comprueba.
>
> La forma de cada tabla —columnas, tipos, nulabilidad, índices y por qué— está
> en [05-BASE-DATOS.md](05-BASE-DATOS.md), y las migraciones (scripts, nombres,
> `synchronize`) en su [apartado 13](05-BASE-DATOS.md#13-migraciones).

---

## Volcar el esquema real

Con la infraestructura de desarrollo levantada (`npm run docker:up`), el motor
corre en el contenedor `beautyspot-postgres` (publicado en el puerto **5433** del
host) y cada base tiene un usuario que se llama igual que ella:
`beautyspot_auth`, `beautyspot_core`, `beautyspot_booking`, `beautyspot_payment`,
`beautyspot_notification`, `beautyspot_marketplace` y `beautyspot_analytics`.

```bash
# El DDL completo de una base, sin datos
docker exec beautyspot-postgres \
  pg_dump -U beautyspot_core --schema-only beautyspot_core

# Sólo una tabla
docker exec beautyspot-postgres \
  pg_dump -U beautyspot_core --schema-only -t clients beautyspot_core

# Columnas, índices y restricciones de una tabla, ya formateados
docker exec beautyspot-postgres \
  psql -U beautyspot_booking -d beautyspot_booking -c '\d appointments'
```

En desarrollo el esquema lo crea `synchronize` a partir de las entidades, así
que el volcado no trae los índices de expresión, que sólo crean las migraciones
(ver [05-BASE-DATOS.md](05-BASE-DATOS.md#13-migraciones)).

---

## Catálogos

Una columna con un conjunto cerrado de valores es de una de estas dos formas.

### Enum de Postgres

Los crea TypeORM y **el nombre lo deriva de la tabla y la columna**:
`{tabla}_{columna}_enum`. No son tipos compartidos: `outbox_messages_status_enum`
existe cinco veces, una en cada base que lleva la tabla. Al escribir un `INSERT`
a mano el `CAST` va con ese nombre:

```sql
INSERT INTO appointments (..., status) VALUES (..., 'CONFIRMED'::appointments_status_enum);
```

| Base             | Tipo                          | Valores                                                                                                                                                                                                                                        |
| ---------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| auth             | `memberships_role_enum`       | `SUPER_ADMIN`, `OWNER`, `ADMIN`, `PROFESSIONAL`, `RECEPTIONIST`, `CLIENT`                                                                                                                                                                      |
| booking          | `appointments_status_enum`    | `PENDING`, `CONFIRMED`, `IN_PROGRESS`, `COMPLETED`, `CANCELLED`, `NO_SHOW`                                                                                                                                                                     |
| notification     | `notifications_type_enum`     | `APPOINTMENT_CREATED`, `APPOINTMENT_CONFIRMED`, `APPOINTMENT_REMINDER`, `APPOINTMENT_CANCELLED`, `APPOINTMENT_RESCHEDULED`, `APPOINTMENT_COMPLETED`, `PAYMENT_REGISTERED`, `REVIEW_RECEIVED`, `MEMBERSHIP_INVITATION`, `PROMOTION`, `BIRTHDAY` |
| notification     | `notifications_channel_enum`  | `IN_APP`, `EMAIL`, `PUSH`, `WHATSAPP`, `SMS`                                                                                                                                                                                                   |
| las 5 con outbox | `outbox_messages_status_enum` | `PENDING`, `PROCESSED`, `DEAD`                                                                                                                                                                                                                 |

Añadir un valor es `ALTER TYPE … ADD VALUE IF NOT EXISTS`, y esas migraciones no
revierten: Postgres no sabe quitar un valor de un enum, y un valor de más es
inocuo.

### `varchar` con `CHECK`

Es la forma de todo catálogo nuevo: añadir un valor es rehacer la restricción en
su sitio, sin un `ALTER TYPE` coordinado entre los servicios que leen la
columna. La restricción la genera `enCatalogo` (`packages/database`) como
`"columna" IN (...)`, admitiendo `NULL` donde la columna es opcional.

| Base        | Tabla.columna                     | Restricción                           | Valores                                                                                       |
| ----------- | --------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------- |
| core        | `campos_de_ficha.tipo`            | `CHK_campos_de_ficha_tipo`            | `texto`, `numero`, `fecha`, `si_no`, `opciones`                                               |
| core        | `canjes_de_puntos.estado`         | `CHK_canjes_de_puntos_estado`         | `RESERVADO`, `CONFIRMADO`, `DEVUELTO`                                                         |
| booking     | `appointments.cancel_reason_type` | `CHK_appointments_cancel_reason_type` | `CLIENTE_CANCELA`, `NEGOCIO_CANCELA`, `PROFESIONAL_NO_DISPONIBLE`, `DUPLICADA`, `OTRO` o nulo |
| payment     | `payments.method`                 | `CHK_payments_method`                 | `CASH`, `CARD`, `TRANSFER`, `OTHER`, `MIXED`                                                  |
| payment     | `payments.status`                 | `CHK_payments_status`                 | `PENDING`, `COMPLETED`, `PARTIALLY_REFUNDED`, `REFUNDED`, `CANCELLED`                         |
| payment     | `payment_splits.method`           | `CHK_payment_splits_method`           | `CASH`, `CARD`, `TRANSFER`, `OTHER`                                                           |
| payment     | `invoices.status`                 | `CHK_invoices_status`                 | `DRAFT`, `SENT`, `PAID`, `CANCELLED`                                                          |
| payment     | `cash_movements.type`             | `CHK_cash_movements_type`             | `IN`, `OUT`                                                                                   |
| payment     | `cash_movements.method`           | `CHK_cash_movements_method`           | `CASH`, `CARD`, `TRANSFER`, `OTHER` o nulo                                                    |
| marketplace | `reviews.status`                  | `CHK_reviews_status`                  | `PUBLICADA`, `OCULTA`                                                                         |
| marketplace | `review_reports.reason`           | `CHK_review_reports_reason`           | `OFENSIVA`, `FALSA`, `SPAM`, `DATOS_PERSONALES`, `OTRO`                                       |

`notification_preferences.type` y `.channel` son `varchar` sin `CHECK`: los
valida el DTO contra los mismos catálogos que los enum de `notifications`.

Los demás `CHECK` no son catálogos sino invariantes (`CHK_procesado_cabe`,
`CHK_payments_importes`, `CHK_reviews_rating`…), y se explican junto a su tabla
en [05-BASE-DATOS.md](05-BASE-DATOS.md).

---

## Datos iniciales

Las bases nacen **vacías**: `infra/docker/postgres/init.sh` sólo crea las siete
bases con sus usuarios, y el esquema lo pone `synchronize` en desarrollo o las
migraciones en producción.

Los **roles no se siembran**: son un `enum` de TypeScript
(`packages/shared-types/src/auth.types.ts`) y el rol de cada usuario en cada
negocio vive en `memberships.role`.

Para desarrollo, `npm run seed` carga dos negocios, una cuenta por rol y unos dos
meses de actividad, escribiendo directamente en las bases (ver
[SETUP.md](SETUP.md) y `tools/seed/README.md`).

Fuera de la siembra, los datos nacen del uso:

1. `POST /api/v1/auth/register` crea sólo el usuario, sin negocio ni membresía,
   y con `email_verified = false`; el login exige verificar el correo.
2. El alta del negocio (`POST /api/v1/core/businesses`) lo crea y, salvo que se
   pida `sembrar: false`, en la misma transacción le pone el catálogo y el
   horario típicos de su `businessType`: categorías de servicio y de
   profesional, servicios y `business_hours`. El usuario queda como `OWNER` en
   `memberships`.
3. Al crear un profesional, core publica `core.professional.created` y booking
   le genera una disponibilidad de lunes a domingo de 09:00 a 18:00.

No hay forma de crear una cuenta `SUPER_ADMIN`. El rol existe en el enum y lo
comprueban los guards, pero no se puede asignar: el DTO de membresías lo excluye,
y `memberships` hereda de `TenantEntity`, así que exige un `business_id` que un
administrador de plataforma no tiene.

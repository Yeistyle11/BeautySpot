# 08 - Roles y permisos

Cómo decide BeautySpot quién puede hacer qué. El permiso que se aplica es el
`@Roles(...)` de cada ruta, enumerado ruta por ruta en [API.md](API.md); este
documento explica el modelo y resume el reparto por área. Si una tabla de aquí
contradice a API.md o al código, manda el código.

---

## Los seis roles

| Rol            | Alcance                                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------------------- |
| `SUPER_ADMIN`  | Toda la plataforma. `RolesGuard` y `BusinessScopeGuard` lo dejan pasar siempre. **No se puede asignar** (ver abajo) |
| `OWNER`        | Su negocio, incluida la facturación, la baja del negocio y los cambios de rol                                       |
| `ADMIN`        | Su negocio, sin facturación, sin dar de baja el negocio y sin tocar membresías ajenas                               |
| `PROFESSIONAL` | Ve la agenda y el catálogo del negocio; solo opera sus propias citas                                                |
| `RECEPTIONIST` | Citas, clientes, cobros, facturas y caja                                                                            |
| `CLIENT`       | Marketplace, sus citas, sus facturas, sus reseñas y su ficha de cliente                                             |

No hay herencia entre roles ni permisos sueltos por usuario: cada ruta enumera los
roles que admite y no existe un decorador del tipo `@RequirePermissions`.

`SUPER_ADMIN` aparece en guards y en muchos `@Roles`, pero ninguna vía lo concede:
`ASSIGNABLE_ROLES` (`auth-service/src/modules/memberships/dto/membership.dto.ts`)
lo excluye, el registro crea `OWNER` y la siembra no crea ninguno (ver
[13-SCHEMA-BASEDATOS.md](13-SCHEMA-BASEDATOS.md#datos-iniciales)).

---

## Cómo se aplica

### El token

Lo emite auth-service (`generateTokens` en `auth.service.ts`):

```json
{
  "sub": "uuid-del-usuario",
  "email": "usuario@email.com",
  "role": "ADMIN",
  "businessId": "uuid-del-negocio-principal",
  "businessIds": ["uuid-1", "uuid-2"],
  "memberships": [{ "businessId": "uuid-1", "role": "ADMIN" }],
  "tokenVersion": 3,
  "typ": "access"
}
```

- Solo cuentan las membresías **activas y aceptadas**; sin ninguna, el rol es
  `CLIENT` y no hay `businessId`.
- No lleva `branchId`: la sede activa la elige el panel y viaja en la cabecera
  `x-branch-id`.
- `tokenVersion` hace revocable el token: si no coincide con la versión vigente
  del usuario (Redis, con auth-service como fuente), el token no vale aunque no
  haya expirado. Cambiar un rol o desactivar una membresía sube la versión.

### Negocio activo

Quien trabaja en varios negocios elige uno en el panel (`BusinessSwitcher`), y el
frontend lo manda en `x-business-id`. El gateway lo acepta si está entre los
`businessIds` del token (o si es `SUPER_ADMIN`) y si no responde 403; sin
cabecera usa el `businessId` principal. Así el cliente no puede apuntar a un
negocio ajeno. Después, `JwtAuthGuard` toma como rol el de la membresía de ese
negocio, de modo que alguien puede ser `ADMIN` en uno y `PROFESSIONAL` en otro sin
volver a iniciar sesión.

### Los guards

Viven en `packages/nest-common` y `createMicroserviceApp` los registra
globalmente en los siete servicios de negocio, en este orden:

| Guard                 | Qué comprueba                                                                     | Cómo se salta                                                 |
| --------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `InternalSecretGuard` | En las rutas `@Internal()`, la cabecera con `INTERNAL_API_SECRET`                 | No actúa fuera de `@Internal()`                               |
| `JwtAuthGuard`        | Firma, expiración y `tokenVersion`; deja el usuario en `request.user`             | `@Public()`                                                   |
| `BusinessScopeGuard`  | `x-business-id` presente, UUID válido y entre los del token (salvo `SUPER_ADMIN`) | `@Public()`, `@SkipBusinessScope()`, `/health`, `/internal/*` |
| `RolesGuard`          | Que el rol esté entre los de `@Roles(...)`; `SUPER_ADMIN` pasa siempre            | Sin `@Roles`, pasa cualquier autenticado                      |

`@Roles` en la clase vale para todas sus rutas; en un método, sustituye al de la
clase. Las rutas propias del cliente (`/mine`, `/me`)
llevan `@SkipBusinessScope()` porque un cliente no pertenece a ningún negocio.

### El filtro por negocio

Las tablas de negocio heredan de `TenantEntity` (`packages/database`), que añade
la columna `business_id`. El filtro es **explícito**: cada consulta incluye el
`businessId` que dejó el guard (`@BusinessId()`), directamente o a través de
`TenantCrudService`. No hay un interceptor que lo inyecte, así que una consulta
nueva que lo omita es un fallo de aislamiento; los tests de integración con dos
negocios son los que lo vigilan.

### El frontend solo pinta

`apps/frontend/src/lib/permissions.ts` define `PAGES` (qué rol ve cada página) y
`ACTIONS` (qué rol ve cada botón), con `canAccess`, `canDo` y `getDefaultPath`, y
`src/middleware.ts` redirige en el Edge cuando el rol no puede ver la ruta. Es
experiencia de usuario: decide el backend. Al cambiar los roles de una ruta hay
que tocar los dos sitios; si se olvida uno, el fallo es cosmético (un botón que da
403 o que falta), no un agujero. Divergencias actuales:

- `cash_register_close` es solo `OWNER`/`ADMIN` en el frontend, mientras que el
  backend deja cerrar la caja también a `RECEPTIONIST`.
- `/dashboard/notifications` y `/dashboard/settings` incluyen `SUPER_ADMIN`, pero
  las rutas de notificaciones no lo listan (pasaría igualmente por `RolesGuard`).

---

## Reparto por área

Resumen de los `@Roles` reales. «Negocio» significa acotado al negocio activo.
El detalle por ruta, con sus excepciones, está en [API.md](API.md).

| Área                                                | OWNER                      | ADMIN                       | PROFESSIONAL                | RECEPTIONIST                                              | CLIENT                                        |
| --------------------------------------------------- | -------------------------- | --------------------------- | --------------------------- | --------------------------------------------------------- | --------------------------------------------- |
| Negocio (`core/businesses`)                         | Crear, editar, baja        | Crear, editar               | Ver                         | Ver                                                       | Crear su primer negocio                       |
| Ajustes y facturación (`business-config`)           | Todo                       | Todo menos facturación      | -                           | -                                                         | -                                             |
| Horario del negocio                                 | Ver, editar                | Ver, editar                 | -                           | Ver                                                       | -                                             |
| Sucursales                                          | CRUD                       | CRUD                        | Ver                         | Ver                                                       | -                                             |
| Profesionales                                       | CRUD, servicios            | CRUD, servicios             | Listar                      | Listar                                                    | Perfil público                                |
| Servicios y categorías                              | CRUD                       | CRUD                        | Listar                      | Listar                                                    | Catálogo público                              |
| Clientes                                            | CRUD, fusionar, anonimizar | CRUD, fusionar, anonimizar  | Listar                      | Crear, ver, editar                                        | Su propia ficha (`/clients/me`)               |
| Citas                                               | Todo                       | Todo                        | Ver todas; operar las suyas | Crear, cancelar, reagendar, confirmar, completar, no-show | Reservar, ver, cancelar y reagendar las suyas |
| Disponibilidad y bloqueos                           | Ver, editar                | Ver, editar                 | Ver disponibilidad          | Ver bloqueos del día                                      | -                                             |
| Pagos                                               | Todo, devolver             | Todo, devolver              | -                           | Registrar, listar                                         | -                                             |
| Facturas                                            | Todo                       | Todo                        | -                           | Emitir, listar, PDF                                       | Las suyas y su PDF                            |
| Caja                                                | Todo                       | Todo                        | -                           | Todo                                                      | -                                             |
| Personal y membresías (`auth/users`, `memberships`) | Todo, cambiar roles        | Alta y edición del personal | -                           | -                                                         | -                                             |
| Perfil de marketplace                               | Editar, publicar           | Editar, publicar            | -                           | -                                                         | -                                             |
| Reseñas                                             | Responder, ocultar         | Responder, ocultar          | -                           | -                                                         | Escribir, editar y borrar la suya             |
| Notificaciones in-app                               | Las suyas                  | Las suyas                   | Las suyas                   | -                                                         | Las suyas                                     |
| Analítica y reportes                                | Ver                        | Ver                         | -                           | -                                                         | -                                             |

`SUPER_ADMIN` no aparece porque pasa todas las comprobaciones de rol y de negocio.

---

## Reglas que no caben en `@Roles`

**El profesional ve la agenda entera pero solo opera la suya.** Confirmar,
iniciar, completar y marcar no-show pasan por `soloSiEsSuya`
(`appointments.controller.ts`), que exige que la cita sea suya. Su búsqueda en la
agenda mira solo el nombre del cliente, no el correo ni el teléfono
(`soloNombre`).

**El cliente cancela y reagenda con antelación.** Las rutas `/appointments/mine/*`
exigen la antelación mínima del negocio (`horasMinimasDeCancelacion`, configurable
en `business-config/reservas`; si core no responde, 2 h de
`HORAS_MINIMAS_CANCELACION`). Desde el panel se cancela sin esa restricción.

**Las reseñas son del cliente que fue atendido.** Solo se escribe sobre una cita
propia completada, una por cita. El negocio responde y oculta (`PATCH
/:id/moderar`), y una reseña oculta deja de contar en su media. Denunciar y
marcar como útil están abiertos a cualquier autenticado, una vez por reseña;
denunciar solo incrementa `report_count`. No hay moderación de plataforma.

**Membresías.** Un usuario tiene como mucho una membresía por negocio (`@Unique(["userId",
"businessId"])`) y puede tener varias en negocios distintos. La entidad
(`auth-service/src/entities/membership.entity.ts`) guarda `role`, `active`,
`invitedBy` y `acceptedAt`. Las reglas viven en `MembershipsService`:

- Solo `OWNER` (o `SUPER_ADMIN`) concede el rol `OWNER` (`puedeAsignarRol`).
- El rol del dueño solo lo cambia un `SUPER_ADMIN`, y el dueño no se puede
  desactivar.
- `POST /memberships` crea la membresía pendiente (`acceptedAt` nulo) y no da
  acceso hasta que el usuario la acepta (`POST /memberships/:id/accept`).
- Desactivar es una baja lógica: el historial se conserva.

El alta habitual del personal no pasa por invitación sino por
`POST /auth/users/staff`, que crea la cuenta sin contraseña y le envía un enlace
para elegirla (ver [API.md](API.md#usuarios-y-personal--apiv1authusers)).

---

## Auditoría

auth-service escribe en `audit_logs` (`AuditLog`: `userId`, `action`, `entity`,
`entityId`, `changes`, `ip`, `userAgent`) los eventos de cuenta y de permisos:
registro, verificación de correo, login, logout, bloqueos por intentos,
recuperación y cambio de contraseña, altas, ediciones y (des)activaciones del
personal, y altas, aceptaciones, cambios de rol y bajas de membresías. Una purga
borra las entradas de más de 365 días (`DIAS_DE_AUDITORIA`). No hay ruta para
consultarla: se lee en la base de datos. Los demás servicios no auditan.

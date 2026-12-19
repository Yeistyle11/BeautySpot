# Despliegue de BeautySpot en producción

Guía de despliegue de la arquitectura actual: monorepo Turborepo con 8
microservicios NestJS, frontend Next.js 16, PostgreSQL 16, Redis 7 y RabbitMQ 4.

> Para el entorno de desarrollo local, ver [docs/SETUP.md](docs/SETUP.md).

---

## Esquema de base de datos

`synchronize` de TypeORM está deshabilitado cuando `NODE_ENV=production`
(`packages/database/src/config/typeorm.config.ts`: `synchronize: !isProduction && synchronize`):
en producción el esquema lo crea **exclusivamente** una migración. Los siete
servicios con base de datos tienen el suyo completo:

| Servicio               | Migraciones | Tablas |
| ---------------------- | ----------- | ------ |
| `auth-service`         | 4           | 6      |
| `core-service`         | 20          | 14     |
| `booking-service`      | 14          | 6      |
| `payment-service`      | 20          | 8      |
| `notification-service` | 6           | 3      |
| `marketplace-service`  | 12          | 6      |
| `analytics-service`    | 6           | 6      |

La primera de cada servicio (`InitialSchema`) levanta el esquema entero; las
demás son los cambios posteriores, en orden.

Las migraciones reproducen literalmente lo que genera `synchronize`, incluidos
los nombres autogenerados de índices y constraints (`IDX_…`, `FK_…`, `UQ_…`,
`PK_…`). Esos nombres no se pueden inventar: si no coinciden, el ORM los toma
por objetos distintos y el esquema queda desincronizado aunque a la vista sea
idéntico. Por eso los índices con nombre propio hay que declararlos **también en
la entidad**, con ese mismo nombre.

Cada servicio tiene un `schema-migrations.int-test.ts` que levanta el esquema
desde cero **sólo con las migraciones** y comprueba que a `synchronize` no le
queda después ningún cambio pendiente. Es lo que impide que una migración se
desvíe de las entidades sin que nadie se entere hasta el despliegue: en
desarrollo y en los tests el esquema lo crea `synchronize`, así que un error en
el DDL no se nota antes.

### Ejecutar las migraciones

```bash
# aplicar las pendientes de un servicio
npm run migration:run --workspace @beautyspot/core-service

# generar una nueva tras cambiar entidades (necesita la BD viva)
npm run migration:generate --workspace @beautyspot/core-service -- src/migrations/NombreDescriptivo
```

**No se ejecutan al arrancar** (`migrationsRun: false`), y es deliberado: con
varias réplicas del mismo servicio todas competirían por migrar a la vez, y un
fallo de migración dejaría al servicio sin arrancar en lugar de fallar en un
paso de despliegue visible. Hay que lanzar `migration:run` de los siete
servicios **antes** de levantar los contenedores.

Lo que sí hace cada servicio al arrancar con `NODE_ENV=production` es
**comprobar** que no falte ninguna: compara las migraciones compiladas en su
`dist/migrations` con la tabla `migrations` y, si hay pendientes, no arranca:

```
No se pudo iniciar el servicio: Hay 1 migración(es) sin aplicar: DevolucionParcial1700000000022.
Aplícalas con `npm run migration:run:dist` antes de arrancar (DEPLOY.md).
```

Sin esa comprobación el servicio arrancaba, su `/health` (`SELECT 1`) seguía
en verde y el fallo salía como 500 en la primera petición que tocara la columna
nueva. Ahora el contenedor no llega a `healthy` y `up -d --wait` lo dice.

La lista de entidades de cada servicio vive en un único `src/orm-entities.ts`
que comparten `app.module.ts` y `data-source.ts`. No la dupliques: si las dos
divergen, `migration:generate` compara el esquema contra una lista incompleta y
propone borrar las tablas que le falten.

---

## Sesión y cookies

La credencial **no la ve el JavaScript de la página**: el gateway convierte los
tokens que emite `auth-service` en cookies `httpOnly` antes de que la respuesta
llegue al navegador, y los quita del cuerpo. Es lo que impide que un XSS se lleve
la sesión.

| Cookie       | Contenido                            | `httpOnly` | Ruta                   |
| ------------ | ------------------------------------ | ---------- | ---------------------- |
| `bs_access`  | Access token                         | Sí         | `/`                    |
| `bs_refresh` | Refresh token                        | Sí         | `/api/v1/auth/refresh` |
| `bs_session` | Rol, negocio y caducidad (sin token) | **No**     | `/`                    |

`bs_session` es legible a propósito: **no es una credencial**, sólo evita que la
interfaz tenga que adivinar con qué permisos entra el usuario. Quien decide es
siempre el backend, con el token de la cookie `httpOnly`.

El refresh se acota a su propia ruta para que no viaje en cada petición. El
frontend renueva sola la sesión al primer 401 y reintenta; varias peticiones que
caduquen a la vez comparten una única renovación, porque el refresh token rota y
si no las demás llegarían con uno ya consumido.

**Variables**: `COOKIE_DOMAIN` va **vacío**, y el navegador ata las cookies al
host exacto que las emitió (`appbeautyspot.com`), que es lo más estricto. El
negocio se resuelve desde el token, no por subdominio, así que no hay otros
hosts en los que la sesión tenga que valer; el dominio padre
(`.appbeautyspot.com`) solo haría falta si los hubiera.
`JWT_EXPIRES_IN` y `JWT_REFRESH_EXPIRES_IN` deben coincidir con los de
`auth-service`: el gateway calcula con ellos la vida de cada cookie. `secure` se
activa solo con `NODE_ENV=production`, porque en `http://localhost` el navegador
descarta las cookies seguras.

### CSRF

Autenticar por cookie significa que el navegador la adjunta sola, así que hay dos
barreras: `SameSite=Lax`, que impide que se envíe en peticiones POST originadas
en otro sitio, y `CsrfOriginGuard`, que rechaza las mutaciones cuyo `Origin` no
esté en `CORS_ORIGINS`. El guard sólo actúa sobre peticiones autenticadas **por
cookie**: una con cabecera `Authorization` no la puede provocar un sitio ajeno.

`auth-service` sigue devolviendo tokens en el cuerpo y no sabe nada de cookies,
de modo que un cliente que no sea un navegador —una app móvil, una
integración— puede seguir usando `Authorization: Bearer`.

---

## Salud de los servicios

Los ocho servicios exponen `GET /health` y los nueve Dockerfile declaran
`HEALTHCHECK` contra él.

- Los 7 microservicios usan el `HealthModule` de `@beautyspot/nest-common`, que
  comprueba las dependencias que cada uno tenga —Postgres con un `SELECT 1`,
  Redis con un `PING`, RabbitMQ mirando si hay canal abierto— y responde **200
  si todas están arriba y 503 si alguna está caída**. El código de estado es lo
  único que miran las _readiness probes_: un 200 con `"unhealthy"` en el cuerpo
  dejaría al orquestador enviando tráfico a un servicio que no puede atender.
- El gateway expone además un health agregado, que consulta el `/health` de los
  siete y hace `PING` a su Redis (sin él, el login y la reserva pública fallan
  cerrados). Responde **200 `healthy` o 503 `degraded`**, así que un monitor
  externo puede vigilar solo esa URL. El desglose por servicio está en
  `/health/detalle`, detrás del secreto interno.

El endpoint es público por diseño: `@Public()` lo exime de `JwtAuthGuard` y de
`BusinessScopeGuard`, `RolesGuard` lo deja pasar al no llevar `@Roles`, y
`InternalSecretGuard` sólo protege `/internal` y lo marcado con `@Internal()`,
como `/health/detalle`.

---

## 1. Requisitos del servidor

| Componente | Versión mínima | Notas                                         |
| ---------- | -------------- | --------------------------------------------- |
| Node.js    | 26.12.1        | La fija `.nvmrc`; la usan CI y las imágenes   |
| npm        | 11.x           | El repo declara `packageManager: npm@11.20.0` |
| Docker     | 24+            | Con Compose v2 (`docker compose`)             |
| PostgreSQL | 16             | Gestionado sirve, con `pg_trgm` disponible    |
| Redis      | 7              | Sesiones, caché de tenants y rate limiting    |
| RabbitMQ   | 4              | Bus de eventos entre servicios                |

Recursos orientativos para un despliegue de un solo nodo: 4 vCPU y 8 GB de RAM.
Son 9 contenedores de aplicación más tres de infraestructura; el build del
frontend es la parte que más memoria consume.

Cada contenedor lleva un tope de memoria (`mem_limit` en el compose): 2 GB
Postgres, 384 MB Redis, 512 MB RabbitMQ, 512 MB cada microservicio, 384 MB el
gateway y 768 MB el frontend. Si `docker stats` muestra un servicio rozando su
tope de forma sostenida, se sube el suyo. El OOM-killer mata entonces ese
contenedor (y `restart` lo levanta) en vez de elegir a Postgres.

RabbitMQ no ve su `mem_limit`: calcula su umbral sobre la RAM de la máquina.
`infra/docker/rabbitmq/memoria.conf` le dice que tiene 512 MB, y con eso frena
a los publicadores al 60 % en vez de dejar que Docker lo mate. Si se cambia su
`mem_limit`, se cambia también ese fichero.

---

## 2. Construcción de las imágenes

Hay dos formas de tener las 9 imágenes en el servidor. Lo normal es
descargarlas de GHCR: son las que construyó y validó la CI para esa versión. La
otra es construirlas en el propio servidor, que es lo que se describe a partir
de «Construirlas en el servidor».

### Descargarlas de GHCR

Una versión se publica con un tag. Desde el equipo de desarrollo, con `main`
actualizado:

```bash
git tag v1.0.1
git push origin v1.0.1
```

La CI corre entera sobre ese commit y, si pasa, el job `publicar` sube las 9
imágenes como `ghcr.io/<usuario>/beautyspot-<imagen>:1.0.1`. Se espera a que
el run termine en verde en la pestaña Actions.

En el servidor, una sola vez:

1. En GitHub, Settings → Developer settings → Personal access tokens → Tokens
   (classic), crear uno con **solo** el permiso `read:packages`. GHCR no acepta
   los tokens de grano fino.
2. Iniciar sesión con él (el usuario es el de GitHub):

   ```bash
   docker login ghcr.io -u <usuario>
   ```

   Pide el token como contraseña y debe responder `Login Succeeded`.

3. En el `.env` de la raíz, `IMAGENES=ghcr.io/<usuario en minúsculas>/beautyspot`.

Después, para cada versión, poner `VERSION=1.0.1` en el `.env` y:

```bash
docker compose -f docker-compose.prod.yml pull
```

Descarga las 9 imágenes. Postgres, Redis y RabbitMQ también se descargan, ya
publicados por sus autores.

### Construirlas en el servidor

Todos los Dockerfile son multi-stage y **exigen que el contexto sea la raíz del
monorepo**, porque necesitan acceso a los workspaces `@beautyspot/*`:

```bash
# Un servicio
docker build -f services/auth-service/Dockerfile -t beautyspot-auth:1.0.0 .

# El frontend
docker build -f apps/frontend/Dockerfile \
  --build-arg NEXT_PUBLIC_SITE_URL=https://appbeautyspot.com \
  -t beautyspot-frontend:1.0.0 .
```

El frontend es el único que necesita `--build-arg`: Next escribe en el build el
rewrite de `/api` hacia `GATEWAY_URL` y las `NEXT_PUBLIC_*`, de modo que el
`env_file` del contenedor llega tarde para ellas. `GATEWAY_URL` ya trae por
defecto `http://api-gateway:3000`; sin `NEXT_PUBLIC_SITE_URL` los enlaces y las
etiquetas Open Graph apuntarían a `localhost`.

El build pasa por Turborepo, que solo entrega a cada tarea las variables
declaradas en `turbo.json`. Por eso la tarea `build` declara `GATEWAY_URL` y
`NEXT_PUBLIC_*`: sin esa línea Turbo descarta `GATEWAY_URL` en silencio, la
imagen reenvía `/api` a `localhost:3000` y toda la API responde 500 aunque el
gateway esté sano. Una variable nueva que el build tenga que ver va también ahí.

Nunca `cd services/auth-service && docker build .`: fallaría al resolver los
paquetes compartidos.

Cada imagen construye con `npx turbo run build --filter=@beautyspot/<paquete>`, lo
que arrastra también los paquetes compartidos de los que depende.

Script para construir las nueve:

```bash
for s in api-gateway auth-service core-service booking-service payment-service \
         notification-service marketplace-service analytics-service; do
  docker build -f "services/$s/Dockerfile" -t "beautyspot-$s:$VERSION" .
done
docker build -f apps/frontend/Dockerfile \
  --build-arg NEXT_PUBLIC_SITE_URL=https://appbeautyspot.com \
  -t "beautyspot-frontend:$VERSION" .
```

Las nueve hacen cada una su `npm ci` completo (las versiones exactas del lockfile,
las mismas que validó CI), así que en un servidor de
2 vCPU tardan del orden de una hora; construirlas de una en una, como el bucle,
evita que el build del frontend se quede sin memoria.

`.dockerignore` deja fuera `env/*.env`: el `COPY . .` del builder no arrastra a
las capas de la imagen los secretos de producción que viven en el mismo
directorio.

El CI ya valida que las nueve imágenes construyen en cada cambio relevante; ver
[docs/CI-CD.md](docs/CI-CD.md).

---

## 3. Orquestación de la aplicación

`docker-compose.prod.yml` levanta los 12 contenedores: los 8 servicios, el
frontend, Postgres, Redis y RabbitMQ.

```bash
cp .env.prod.example .env                                   # secretos de infraestructura
for f in env/*.env.example; do cp "$f" "${f%.example}"; done # uno por contenedor
# rellenar todo lo que ponga CAMBIAR (ver env/README.md)

docker compose -f docker-compose.prod.yml up -d
```

Orden de arranque: **primero la infraestructura, después las migraciones y sólo
entonces los servicios.** Las migraciones no se aplican solas:

```bash
docker compose -f docker-compose.prod.yml up -d --wait postgres redis rabbitmq
for s in auth core booking payment notification marketplace analytics; do
  docker compose -f docker-compose.prod.yml run --rm --no-deps \
    "$s-service" npm run migration:run:dist
done
docker compose -f docker-compose.prod.yml up -d --wait
```

Cada migración corre dentro de la imagen de su servicio, con su `env_file` y en
la red de Docker, así que el servidor no necesita Node instalado ni Postgres
publicado. `migration:run:dist` aplica las migraciones ya compiladas en `dist/`
con `node`: la imagen no lleva el compilador ni ninguna otra dependencia de
desarrollo. En desarrollo se usa `migration:run`, que las toma de `src/`.

Puntos importantes:

- **Postgres no habla TLS dentro de la red de Docker**, y con
  `NODE_ENV=production` el ORM lo exige. Por eso el `DATABASE_URL` de las
  plantillas termina en `?sslmode=disable`, que `pg` antepone a la opción `ssl`
  del ORM. Con un Postgres gestionado fuera del host, quitarlo.
- La migración `BusquedaDeClientes` de core ejecuta
  `CREATE EXTENSION IF NOT EXISTS "pg_trgm"`, que exige permiso de superusuario
  en la base. En un Postgres gestionado con un usuario por base hay que
  habilitar la extensión antes, desde la consola del proveedor, o la migración
  falla.
- **Sólo el gateway y el frontend publican puertos**, y sólo en `127.0.0.1`:
  se espera un reverse proxy con TLS por delante. Postgres, Redis, RabbitMQ y los
  7 microservicios no son accesibles desde fuera del host.
- Dentro de la red de Docker las URLs entre servicios usan el nombre del
  contenedor (`http://auth-service:3001`), no `localhost`. La excepción es
  `NEXT_PUBLIC_SITE_URL`: la resuelve el navegador, así que es la URL pública.
- Los `depends_on` esperan a `service_healthy`, no a que el contenedor arranque.
  Por eso importa el `HEALTHCHECK` de los 9 Dockerfile: sin él, el gateway
  empezaría a proxear hacia servicios que todavía no han abierto su conexión a
  la base de datos.
- El panel de RabbitMQ (15672) **no se publica**.
- El CI valida en cada cambio que el fichero parsea y que no le falta ninguna
  variable, con `docker compose config`.

### Usuarios de base de datos

`infra/docker/postgres/init.sh` crea las 7 bases, cada una con **su propio
usuario, dueño sólo de esa base y sin `SUPERUSER`**, y revoca el `CONNECT` a
`PUBLIC` para que los demás servicios no puedan siquiera conectarse a ella.

Las 7 bases son `beautyspot_auth`, `beautyspot_core`, `beautyspot_booking`,
`beautyspot_payment`, `beautyspot_notification`, `beautyspot_marketplace` y
`beautyspot_analytics`, y el usuario de cada una se llama igual. El
`api-gateway` no tiene base de datos propia.

Las contraseñas se pasan por entorno —`BEAUTYSPOT_AUTH_PASSWORD`,
`BEAUTYSPOT_CORE_PASSWORD`, …—; **hay que definir las siete en producción**,
porque el valor por defecto (el propio nombre del usuario) sólo sirve para
desarrollo local.

> El script sólo se ejecuta en el **primer arranque del volumen**. Sobre un
> volumen ya creado no tiene efecto: para aplicar un cambio hay que recrearlo
> con `docker volume rm beautyspot_postgres_data`.

---

## 4. Variables de entorno

Cada servicio lee su propio `.env`. Los `.env.example` del repositorio contienen los
valores de desarrollo y sirven de plantilla.

### Comunes a todos los servicios

| Variable              | Descripción                                                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`            | **`production`** — activa SSL, desactiva `synchronize`, fija los pools de producción y limita el logging a `error`/`warn`                         |
| `DB_POOL_MAX`         | Opcional. Máximo de conexiones a Postgres del servicio. Por defecto 15 en analytics y 10 en el resto, que suman 75 de las 100 que admite Postgres |
| `PORT`                | Puerto de escucha (ver tabla de servicios)                                                                                                        |
| `DATABASE_URL`        | `postgresql://usuario:clave@postgres:5432/beautyspot_<servicio>`                                                                                  |
| `RABBITMQ_URL`        | `amqp://usuario:clave@rabbitmq:5672`                                                                                                              |
| `INTERNAL_API_SECRET` | Secreto compartido de las rutas `internal/*`. **El mismo en todos los servicios**                                                                 |
| `CORS_ORIGINS`        | Orígenes permitidos, separados por coma. En producción, el dominio real                                                                           |

Redis se configura **siempre** con `REDIS_HOST`, `REDIS_PORT` y
`REDIS_PASSWORD`. Es la única forma que lee el código (`RedisCacheService`, el
`RedisModule` del gateway y BullMQ en notification).

> `REDIS_URL` no se lee en ninguna parte: si un servicio la define creyendo que
> basta con eso, se conecta al `localhost:6379` por defecto y sin contraseña, no
> al Redis configurado.

**Redis no se publica al exterior y lleva contraseña propia por despliegue.** El
`redis123` del compose de desarrollo no debe salir de ahí. Por Redis pasa la cola
de correo, y el cuerpo de un correo de confirmación o de restablecimiento lleva
su enlace con el token en claro: tiene que llevarlo, es lo que el usuario pulsa.
Quien pueda leer esa cola puede tomar cualquier cuenta sin necesidad de acceder
al correo de nadie. Los trabajos se borran al terminar y los fallidos duran diez
minutos, pero eso acota la ventana, no la cierra.

### Específicas por servicio

**api-gateway (3000)** — no tiene base de datos.

| Variable                 | Descripción                                    |
| ------------------------ | ---------------------------------------------- |
| `JWT_SECRET`             | Debe coincidir con el de `auth-service`        |
| `{SERVICIO}_SERVICE_URL` | URL interna de cada uno de los 7 servicios     |
| `RATE_LIMIT_AUTH_MAX`    | Límite de peticiones en rutas de autenticación |
| `RATE_LIMIT_GENERAL_MAX` | Límite general                                 |

**auth-service (3001)**

| Variable                 | Descripción                                        |
| ------------------------ | -------------------------------------------------- |
| `JWT_SECRET`             | Firma del access token                             |
| `JWT_REFRESH_SECRET`     | Firma del refresh token, **distinto del anterior** |
| `JWT_EXPIRES_IN`         | `15m` por defecto                                  |
| `JWT_REFRESH_EXPIRES_IN` | `7d` por defecto                                   |
| `BCRYPT_SALT_ROUNDS`     | `12`                                               |

**core-service (3002)** — imágenes que suben los negocios

| Variable       | Descripción                                                                 |
| -------------- | --------------------------------------------------------------------------- |
| `MEDIA_DRIVER` | `disco` (por defecto) o `s3`                                                |
| `MEDIA_DIR`    | Carpeta de las imágenes con `disco`: `/data/media`, el volumen `media_data` |

Con `MEDIA_DRIVER=s3` las imágenes van a un bucket compatible con S3 (AWS,
Cloudflare R2, MinIO) en lugar del disco, sin tocar código: `AWS_S3_BUCKET`,
`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION` (`auto` en R2) y, para
R2 o MinIO, `AWS_ENDPOINT`. El bucket no necesita ser público: las imágenes las
sirve la app en `/media/…`. Pasar de uno a otro exige copiar antes los archivos,
con la misma estructura de carpetas, al nuevo almacén.

**notification-service (3005)** — correo saliente

| Variable      | Descripción                                      |
| ------------- | ------------------------------------------------ |
| `SMTP_HOST`   | Servidor SMTP                                    |
| `SMTP_PORT`   | `587`                                            |
| `SMTP_SECURE` | `false` con STARTTLS en 587, `true` en 465       |
| `SMTP_USER`   | Usuario                                          |
| `SMTP_PASS`   | Contraseña o clave de aplicación                 |
| `EMAIL_FROM`  | Remitente, p. ej. `BeautySpot <noreply@…>`       |
| `APP_URL`     | URL pública, usada en los enlaces de los correos |

> `APP_URL` es la del **frontend**, no la del gateway. Las pantallas que canjean
> esos enlaces —`/verify-email`, `/reset-password`— las sirve la aplicación; si
> apunta al API, quien abra el correo recibe un 404 en JSON y se queda sin poder
> confirmar su cuenta ni recuperar su contraseña.

**frontend (8080)**

| Variable                  | Descripción                                         |
| ------------------------- | --------------------------------------------------- |
| `GATEWAY_URL`             | Gateway al que el servidor de Next reenvía `/api/*` |
| `NEXT_PUBLIC_IMAGE_HOSTS` | Hosts extra permitidos para optimizar imágenes      |

> El navegador pide `/api/v1/...` a su propio origen y el `rewrite` de
> `apps/frontend/next.config.js` lo reenvía a `GATEWAY_URL`, que se resuelve
> dentro de la red de Docker (`http://api-gateway:3000`). El gateway no necesita
> publicar puerto para el tráfico del panel, y no hay CORS entre navegador y API.
>
> Ese salto de más cuenta para la IP del cliente: con el reverse proxy TLS
> delante, `TRUST_PROXY` del gateway vale **2**. Con uno menos, el rate limit por
> IP agrupa a todos los usuarios del panel en una sola cuota.

### Generar secretos

```bash
# JWT_SECRET, JWT_REFRESH_SECRET, INTERNAL_API_SECRET
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Reglas: un valor distinto por secreto, nunca los del `.env.example`, y fuera del
control de versiones. El `.gitignore` cubre cualquier variante de `.env` y las
copias de seguridad; solo se versionan las plantillas `.env.example` y los
`.env.test`, que apuntan a la infraestructura de pruebas y no llevan secreto real.

### Rotar un secreto

Se rota cuando un secreto puede haberse filtrado (alguien con acceso se va, un
`.env` acabó donde no debía) y, por higiene, una vez al año. Los tres secretos de
la aplicación admiten una **variable `_ANTERIOR`** mientras dura el cambio:

- se firma y se envía siempre con el actual;
- se acepta también lo firmado o enviado con el anterior;
- el arranque valida el anterior con las mismas reglas, y rechaza que sea igual
  al actual.

El llavero tiene dos llaves durante un rato y nadie se queda fuera. En los tres
casos el procedimiento es el mismo, cambiando solo qué archivos y cuánto se
espera.

| Secreto               | Archivos `env/` que lo llevan | Espera antes de retirar el anterior      |
| --------------------- | ----------------------------- | ---------------------------------------- |
| `JWT_SECRET`          | los 8 servicios               | 15 min (`JWT_EXPIRES_IN`)                |
| `JWT_REFRESH_SECRET`  | solo `auth-service.env`       | 7 días (`JWT_REFRESH_EXPIRES_IN`)        |
| `INTERNAL_API_SECRET` | los 8 servicios               | ninguna: en cuanto los 8 estén `healthy` |

Pasos, un secreto cada vez:

1. Generar el nuevo valor (comando de arriba) y anotarlo.

2. En **cada** archivo de la tabla, añadir la línea `<SECRETO>_ANTERIOR=` con el
   valor que tiene ahora, y poner el nuevo en `<SECRETO>=`. Por ejemplo:

   ```bash
   JWT_SECRET=<nuevo>
   JWT_SECRET_ANTERIOR=<el que había>
   ```

3. Recrear los contenedores para que lean el entorno nuevo:

   ```bash
   docker compose -f docker-compose.prod.yml up -d --wait
   ```

   Debe terminar con todos los servicios `Healthy`. Si alguno no arranca, su log
   (`docker compose … logs <servicio>`) dice qué variable falla.

4. Esperar lo que indica la tabla. Mientras tanto, las sesiones abiertas y las
   llamadas entre servicios siguen funcionando.

5. Borrar las líneas `<SECRETO>_ANTERIOR` y repetir el paso 3. A partir de aquí el
   valor viejo ya no abre nada.

Para `INTERNAL_API_SECRET` el orden de reinicio no importa: un servicio que llama
con el nuevo a otro que aún no lo conoce recibe un rechazo del secreto
(`INTERNAL_SECRET_REJECTED`) y repite con el anterior. Un 403 de la lógica de la
ruta no se repite.

**Lo que no tiene `_ANTERIOR`** se cambia con un corte breve:

- **Contraseñas de Postgres.** Las de `.env` solo se aplican al crear el
  volumen, así que en un servidor en marcha se cambian en la base:

  ```bash
  docker compose -f docker-compose.prod.yml exec postgres \
    psql -U "<POSTGRES_USER del .env>" -c "ALTER USER beautyspot_core PASSWORD '<nueva>'"
  ```

  Debe responder `ALTER ROLE`. Después se pone la misma en
  `BEAUTYSPOT_CORE_PASSWORD` (`.env`) y en el `DATABASE_URL` de
  `env/core-service.env`, y se recrea ese servicio. Una base cada vez.

- **RabbitMQ.** Como Postgres, `RABBITMQ_PASSWORD` solo se aplica al crear el
  volumen. Primero se cambia en el broker:

  ```bash
  docker compose -f docker-compose.prod.yml exec rabbitmq \
    rabbitmqctl change_password "<RABBITMQ_USER del .env>" '<nueva>'
  ```

  Debe responder `Changing password for user …`. Después, la nueva va en
  `RABBITMQ_PASSWORD` (`.env`) y en el `RABBITMQ_URL` de los `env/*.env`, y
  `up -d`.

- **Redis.** Lee la contraseña en cada arranque: basta con cambiar
  `REDIS_PASSWORD` en `.env` y en los `env/*.env` que la llevan, y `up -d`. Se
  reinician Redis y sus clientes, y con AOF las sesiones se conservan.

---

## 5. Orden de arranque

Las dependencias importan:

1. **Postgres, Redis y RabbitMQ**, y esperar a que estén _healthy_.
2. **Migraciones** de cada servicio (ver [Ejecutar las migraciones](#ejecutar-las-migraciones)).
3. **Los 7 microservicios**. Se pueden arrancar en paralelo: se comunican por
   RabbitMQ y toleran que el destinatario no esté listo, porque los publicadores
   críticos usan el patrón Outbox. Cada consumidor declara sus colas al
   arrancar; hasta entonces el outbox reintenta durante algo más de un minuto
   antes de dar el evento por `DEAD` (ver «Los eventos no llegan»).
4. **api-gateway**, que necesita poder resolver las URLs de los servicios.
5. **frontend**.

```bash
export VERSION=1.0.0   # o en el .env, junto con IMAGENES
docker compose -f docker-compose.prod.yml up -d --wait
```

---

## 6. Reverse proxy y TLS

Todo el tráfico entra por el **frontend** (`127.0.0.1:8080`), que reenvía `/api/*`
al gateway por la red de Docker. El gateway publica su puerto en el loopback
solo para diagnosticar desde el propio servidor; el proxy no lo usa.

Con [Caddy](https://caddyserver.com), instalado en el host, el certificado de
Let's Encrypt se obtiene y se renueva solo. El archivo está versionado en
`infra/caddy/Caddyfile`:

```bash
sudo cp infra/caddy/Caddyfile /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

`validate` debe terminar en `Valid configuration`; si no, no se recarga. El
archivo del repo es la fuente: un cambio se hace ahí y se vuelve a copiar.

`reverse_proxy` ya envía `X-Forwarded-For`, `X-Forwarded-Proto` y `Host`, y
redirige HTTP a HTTPS sin configurar nada. El certificado es uno por host, sin
wildcard: el negocio se resuelve desde el token, no por subdominio.

El rate limiting del gateway se apoya en la IP del cliente, que le llega tras
**dos** saltos —Caddy y el rewrite de Next—, de ahí `TRUST_PROXY=2`. Si el proxy
mandara `/api` directo al gateway, sería un salto y habría que bajarlo a 1; con
uno de más, cualquiera podría elegir su IP en `X-Forwarded-For` y saltarse el
límite.

### El servidor

Lo que el host necesita además de Docker y Caddy. Cada punto con la orden que lo
comprueba y lo que debe responder:

- **Cortafuegos: solo SSH, HTTP y HTTPS.** `sudo ufw status` debe decir
  `Status: active` y listar únicamente `OpenSSH`, `80`, `443` (y `443/udp`, que
  usa Caddy para HTTP/3). Si no está activo:

  ```bash
  sudo ufw allow OpenSSH && sudo ufw allow 80 && sudo ufw allow 443
  sudo ufw enable
  ```

  Primero `OpenSSH`: activarlo sin él corta la sesión. Docker se salta `ufw` con
  los puertos que publica, y por eso el compose publica solo en `127.0.0.1`.

- **Nada más escuchando hacia fuera.** `sudo ss -tlnp | grep -v 127.0.0.1`
  muestra solo `:22`, `:80` y `:443` (además de las líneas de `[::1]`).
- **SSH solo con clave.** `sudo sshd -T | grep -E 'passwordauthentication|permitrootlogin'`
  debe dar `passwordauthentication no` y `permitrootlogin no`. Antes de
  cambiarlo hay que comprobar que se entra con la clave desde otra terminal.
- **Parches de seguridad automáticos.** `systemctl is-enabled unattended-upgrades`
  responde `enabled`. Si no: `sudo apt install unattended-upgrades`.
- **Zona horaria.** `timedatectl` muestra la del negocio: los crons de copias y
  vigilancia la usan.
- **Disco.** `df -h /` por debajo del 70 % antes de construir: cada versión
  añade sus imágenes (`docker system df` dice cuánto ocupan), y la anterior se
  queda como vuelta atrás.

---

## 7. Verificación posterior al despliegue

```bash
# Gateway y los 7 servicios
curl -s http://127.0.0.1:3000/health | jq   # desde el servidor

# El gateway responde y enruta
curl -s https://appbeautyspot.com/api/v1/core/public/businesses | jq

# Login
curl -s -X POST https://appbeautyspot.com/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"...","password":"..."}' | jq
```

Comprobaciones manuales:

- [ ] `GET /health` del gateway devuelve los 7 servicios en verde.
- [ ] Login y navegación por el dashboard.
- [ ] Un negocio publicado se ve en el marketplace público.
- [ ] Una reserva pública crea la cita y llega el correo de confirmación.
- [ ] La tabla `outbox_messages` de booking y payment no acumula filas en
      `PENDING` (si crecen, el relay no está publicando).
- [ ] El panel de RabbitMQ **no** es accesible desde internet.
- [ ] Postgres, Redis y RabbitMQ **no** son accesibles desde internet.

---

## 8. Operación

### Copias de seguridad

Las hace `infra/backup/backup.sh`. Vuelca las 7 bases con `pg_dump -Fc` y
empaqueta las imágenes de los negocios (volumen `media_data`). Lo sube todo
**cifrado y fuera del servidor** con [restic](https://restic.net), y aplica la
retención: 7 copias diarias, 4 semanales y 12 mensuales. Una copia que se queda
en el mismo VPS no sobrevive a perder el VPS. Por eso el destino es un bucket
(Cloudflare R2, S3 o cualquier compatible).

**Puesta en marcha, una vez.** Cada paso se hace en el servidor, como root.

1. Instalar restic:

   ```bash
   apt install -y restic
   restic version        # debe imprimir "restic 0.16" o superior
   ```

2. Crear el bucket en el proveedor y una clave de acceso limitada a ese bucket.

3. Crear el archivo de configuración a partir de la plantilla y rellenarlo:

   ```bash
   mkdir -p /etc/beautyspot
   cp infra/backup/backup.env.example /etc/beautyspot/backup.env
   chmod 600 /etc/beautyspot/backup.env
   nano /etc/beautyspot/backup.env
   ```

   Para `RESTIC_PASSWORD`, generar una clave con `openssl rand -base64 32` y
   **guardarla también fuera del servidor**: sin ella ninguna copia se puede
   restaurar.

4. Inicializar el repositorio:

   ```bash
   set -a; source /etc/beautyspot/backup.env; set +a
   restic init           # debe terminar con "created restic repository"
   ```

5. Hacer la primera copia a mano y comprobar que aparece:

   ```bash
   infra/backup/backup.sh   # termina con "Copia terminada"
   restic snapshots         # lista una instantánea con la etiqueta beautyspot
   ```

6. Programarla cada noche (`crontab -e` como root). La ruta es la del repo en
   el servidor:

   ```cron
   30 3 * * * /opt/beautyspot/infra/backup/backup.sh >> /var/log/beautyspot-backup.log 2>&1
   ```

**Restaurar.** `infra/backup/restaurar.sh [instantánea] [piezas…]` restaura con
`pg_restore --clean --if-exists --single-transaction`. Reemplaza lo que haya, y
si algo falla deja la base como estaba. Sin argumentos restaura la última copia
entera. Antes de restaurar, detener los servicios que escriben en esas bases:

```bash
docker compose -f docker-compose.prod.yml stop core-service booking-service
infra/backup/restaurar.sh latest core booking
docker compose -f docker-compose.prod.yml start core-service booking-service
```

Las piezas son `auth core booking payment notification marketplace analytics`
y `media`. Las instantáneas disponibles se listan con `restic snapshots`.

**Ensayo mensual.** `infra/backup/ensayar.sh` descarga la última copia, la
restaura en un Postgres desechable (no toca producción) y cuenta las filas de
una tabla de cada base. Una copia que nunca se ha restaurado no se sabe si
sirve. Si el ensayo no termina con «Ensayo correcto», las copias no valen y hay
que averiguar por qué antes de que haga falta una.

```cron
0 5 1 * * /opt/beautyspot/infra/backup/ensayar.sh >> /var/log/beautyspot-backup.log 2>&1
```

**Lo que no se respalda:**

- **Redis.** Guarda las sesiones y la cola de correos, y persiste en su volumen
  con AOF (`appendfsync everysec`). Si se pierde el volumen, todos vuelven a
  iniciar sesión y se pierden los correos en cola, pero no hay datos de negocio.
- **RabbitMQ.** Solo lleva mensajes en tránsito. Lo que hay que vigilar es que
  sus colas de fallidos (DLQ) no acumulen mensajes (`tools/dlq`). Sus datos
  están en `rabbit@rabbitmq` dentro del volumen: el compose fija `hostname:
rabbitmq` para que recrear el contenedor no arranque un nodo vacío. Un volumen
  creado sin ese nombre guarda las colas en otra carpeta y, al arrancar con él,
  RabbitMQ empieza de cero; los servicios vuelven a declarar sus colas.

### Redis: activar la persistencia en un servidor que ya está en marcha

El compose arranca Redis con `--appendonly yes`. En un servidor cuyo Redis se
levantó antes sin AOF, recrear el contenedor con la opción nueva puede arrancar
vacío y cerrar la sesión de todos. Para evitarlo, se activa en caliente antes de
desplegar, **una sola vez**:

1. Activar AOF en el Redis que está corriendo (escribe el archivo con lo que hay
   en memoria):

   ```bash
   docker compose -f docker-compose.prod.yml exec redis \
     redis-cli -a "<REDIS_PASSWORD del .env>" CONFIG SET appendonly yes
   ```

   Debe responder `OK`. La contraseña va escrita esta vez porque el Redis
   antiguo aún no tiene `REDISCLI_AUTH`; después del despliegue ya no hace falta.

2. Esperar a que termine de escribirlo:

   ```bash
   docker compose -f docker-compose.prod.yml exec redis \
     redis-cli -a "<REDIS_PASSWORD del .env>" INFO persistence \
     | grep aof_rewrite_in_progress
   ```

   Repetirlo hasta que diga `aof_rewrite_in_progress:0`.

3. Desplegar con normalidad (`docker compose … up -d`). Redis arranca leyendo el
   AOF y nadie pierde la sesión.

### Imágenes: dar el volumen al usuario de la aplicación

Los contenedores corren como el usuario `node` (uid 1000), no como root. Un
volumen `media_data` nuevo nace ya de `node`. Uno creado por una versión
anterior es de root, y core no podría guardar imágenes nuevas: las subidas
fallarían. Se arregla **una sola vez**, antes de desplegar:

1. Averiguar el nombre del volumen (lleva delante el nombre del proyecto):

   ```bash
   docker volume ls | grep media_data
   ```

   Debe salir una línea como `local  beautyspot-demo_media_data`.

2. Cambiarle el dueño, con ese nombre:

   ```bash
   docker run --rm -v beautyspot-demo_media_data:/m alpine chown -R 1000:1000 /m
   ```

   No imprime nada si va bien.

3. Tras desplegar, subir una foto desde el panel y comprobar que se ve.

### Actualización de versión

Cada versión lleva su propia etiqueta (`<IMAGENES>-<servicio>:<VERSION>`),
así que las imágenes de la anterior siguen en el servidor y volver a ella es
cuestión de segundos. Pasos:

1. Anotar la versión que corre ahora; es a la que se volvería:

   ```bash
   grep ^VERSION= .env
   ```

2. Copia de seguridad **antes** de migrar, para tener a qué volver si una
   migración destruye algo:

   ```bash
   sudo infra/backup/backup.sh
   ```

   Debe terminar con `Copia terminada`. Si falla, no se sigue.

3. Traer el código, poner la versión nueva en `VERSION=` del `.env` y tener
   sus 9 imágenes (sección 2): con GHCR, `docker compose -f
docker-compose.prod.yml pull`; si no, construirlas.

   ```bash
   git pull origin main
   ```

   El `git pull` sigue haciendo falta con GHCR: el compose, `infra/` y los
   scripts de copias salen del repositorio.

4. Aplicar las migraciones con las imágenes nuevas y arrancar (el bucle de
   `migration:run` de la sección 4), terminando en:

   ```bash
   docker compose -f docker-compose.prod.yml up -d --wait
   ```

5. Comprobar la sección 7. Si algo va mal, volver atrás (siguiente apartado).

Los servicios son _stateless_: se pueden reemplazar de uno en uno. El único orden
que importa es que las migraciones se apliquen antes de arrancar la versión nueva;
si no, el servicio se niega a arrancar y lo dice en su log.

Una cola que ya no escucha ningún servicio sigue enlazada al exchange y acumula
eventos sin fin. Después de actualizar, se borran las que el código ya no declara
(hoy, `marketplace.core.client.merged`):

```bash
docker compose -f docker-compose.prod.yml exec rabbitmq \
  rabbitmqctl delete_queue marketplace.core.client.merged
```

Si la cola no existe, `rabbitmqctl` lo dice y no pasa nada.

Las imágenes viejas ocupan disco. Cuando una versión lleva unos días estable, se
borran las de dos versiones atrás:

```bash
docker images --format '{{.Repository}}:{{.Tag}}' | grep 'beautyspot-.*:<versión vieja>$' | xargs docker rmi
```

### Volver a la versión anterior

**Lo normal: solo el código.** La versión anterior arranca aunque la base tenga
ya las migraciones de la nueva: el arranque exige que estén aplicadas las suyas,
no que no haya más. Basta con devolver `VERSION=` en el `.env` al valor
anotado en el paso 1 y:

```bash
docker compose -f docker-compose.prod.yml up -d --wait
```

Debe terminar con todos `Healthy`. Funciona mientras las migraciones de la
versión nueva solo **añadan** (tablas, columnas que admiten nulo, índices), que es
como se escriben aquí. No se revierten con `migration:revert`: casi ninguna
reversión deshace datos, y una a medias es peor que ninguna.

**Si la migración rompió datos** (borró o transformó algo que la versión anterior
necesita), entonces sí hay que volver también la base, a la copia del paso 2.
Se pierde lo que se registrara desde entonces, así que antes de hacerlo hay que
anotar qué citas y pagos entraron en ese rato:

```bash
docker compose -f docker-compose.prod.yml stop api-gateway frontend
sudo infra/backup/restaurar.sh               # la última copia, todas las bases
# VERSION= del .env a la anterior
docker compose -f docker-compose.prod.yml up -d --wait
```

Parar el gateway primero impide que entre nada nuevo mientras se restaura.

### Subir de versión la infraestructura

Postgres, Redis y RabbitMQ van fijados a una versión concreta en los tres
compose y en `tests.yml`. Subir un parche (`16.16` → `16.17`) es cambiar el
número en los cuatro sitios, `up -d --wait` y listo. Los saltos mayores piden
más:

- **Postgres (16 → 17).** El formato de los datos cambia entre mayores: la
  versión nueva no arranca sobre el volumen viejo. Se hace con la copia:
  `backup.sh`, parar todo, crear un volumen nuevo con la versión nueva y
  `restaurar.sh` en él. Antes, un `ensayar.sh` con la versión nueva.
- **RabbitMQ (3.13 → 4.x).** Solo se puede saltar desde 3.13, con todas las
  _feature flags_ activadas y con las colas clásicas en su formato 2: la 4.x ya
  no lee el 1, que es el de la 3.13 por defecto, y sin convertirlas arranca las
  colas vacías y pierde los mensajes que hubiera en ellas. Antes de cambiar el
  número:

  ```bash
  docker compose -f docker-compose.prod.yml exec rabbitmq rabbitmqctl set_policy --apply-to queues colas-v2 ".*" '{"queue-version":2}'
  docker compose -f docker-compose.prod.yml exec rabbitmq rabbitmqctl enable_feature_flag all
  docker compose -f docker-compose.prod.yml exec rabbitmq rabbitmq-diagnostics check_if_any_deprecated_features_are_used
  ```

  La política convierte las colas en caliente; la última orden debe terminar
  sin listar nada. Después se cambia la versión y `up -d --wait rabbitmq`, y ya
  en la 4.x:

  ```bash
  docker compose -f docker-compose.prod.yml exec rabbitmq rabbitmqctl list_queues name messages
  docker compose -f docker-compose.prod.yml exec rabbitmq rabbitmqctl clear_policy colas-v2
  docker compose -f docker-compose.prod.yml exec rabbitmq rabbitmqctl enable_feature_flag all
  ```

  La primera debe mostrar los mismos mensajes que antes del salto. La última
  activa las _flags_ de la 4.x, que pedirá el siguiente salto. Los eventos que
  el outbox aún no había publicado siguen en él y salen al volver el broker.
  La 4.x rechaza las colas no durables compartidas
  (`transient_nonexcl_queues`); las de la aplicación son todas durables.

- **Redis (7.4 → 8).** Lee el AOF de la 7, pero cambia la licencia y algún
  comportamiento: hay que leer sus notas de versión antes.

### Vigilancia

Dos piezas, porque cada una ve lo que la otra no:

- **Desde fuera, un monitor de disponibilidad** (UptimeRobot, Better Stack o
  similar; el plan gratuito basta) que pida cada 5 minutos
  `https://<dominio>/api/health` y avise si no responde `200`. Es lo único que
  avisa si se cae el servidor entero. El gateway responde `503` en cuanto un
  servicio o Redis falla, así que también avisa de eso.
- **Dentro del servidor, `infra/vigilancia/vigilar.sh`** cada 15 minutos.
  Revisa:
  - el disco;
  - contenedores parados o que no están sanos;
  - eventos atascados o muertos en el outbox de las 5 bases que lo tienen;
  - la cola de fallidos de RabbitMQ;
  - la caducidad del certificado;
  - que la última copia de seguridad tenga menos de un día.

  Avisa al móvil por [ntfy](https://ntfy.sh): una vez por problema nuevo, con un
  recordatorio cada 6 horas mientras siga, y otra vez cuando se resuelve.

Puesta en marcha del segundo, un paso cada vez:

1. Instalar la app **ntfy** en el móvil y suscribirse a un tema con un nombre
   difícil de adivinar (quien lo conozca puede leer los avisos), por ejemplo
   `beautyspot-` seguido de lo que dé:

   ```bash
   openssl rand -hex 8
   ```

2. Crear la configuración y rellenar `ALERTA_URL` (`https://ntfy.sh/<tema>`) y
   `DOMINIO`:

   ```bash
   sudo install -m 600 infra/vigilancia/vigilancia.env.example /etc/beautyspot/vigilancia.env
   sudo nano /etc/beautyspot/vigilancia.env
   ```

3. Probar que el aviso llega:

   ```bash
   sudo infra/vigilancia/vigilar.sh --probar
   ```

   Debe decir `Aviso de prueba enviado` y sonar el móvil.

4. Una pasada real:

   ```bash
   sudo infra/vigilancia/vigilar.sh
   ```

   En un servidor sano termina con `Sin problemas`. Si lista algo, es real:
   resolverlo antes de seguir.

5. Programarlo (`sudo crontab -e` y añadir la línea, con la ruta del repo):

   ```
   */15 * * * * /ruta/a/beautyspot/infra/vigilancia/vigilar.sh >> /var/log/beautyspot-vigilancia.log 2>&1
   ```

### Logs

Con `NODE_ENV=production` cada línea es un JSON con `nivel`, `hora`, `contexto`,
`mensaje` y **`requestId`**, listo para que un agregador lo indexe sin parsear
texto libre. En desarrollo el formato es el legible de Nest, con el
identificador abreviado como prefijo.

Docker los guarda en `json-file` **con rotación**: 5 archivos de 20 MB por
contenedor (ancla `x-logging` del compose). Sin ella el log crece una línea por
petición hasta llenar el disco, y con el disco lleno Postgres no puede escribir
su WAL. Lo anterior a esos 100 MB se pierde. Si hace falta conservarlo, hay que
enviarlo a un agregador.

El `requestId` nace en el gateway, viaja a los backends en la cabecera
`x-request-id` y se devuelve al cliente en la respuesta. Es lo que permite
reconstruir una petición que atravesó cuatro servicios sin cruzar logs por marca
de tiempo; si un cliente reporta un fallo, ese identificador basta para
encontrarlo. Si la cabecera llega desde fuera se respeta, así que un balanceador
que ya asigne el suyo sigue funcionando.

```bash
docker compose -f docker-compose.prod.yml logs -f api-gateway

# todo lo que ocurrió en una petición concreta, en todos los servicios
docker compose -f docker-compose.prod.yml logs --no-log-prefix \
  | grep '"requestId":"<id>"'
```

El logging de TypeORM se limita a `error` y `warn`, y `maxQueryExecutionTime` es
de 1000 ms: las consultas más lentas aparecen como aviso, que es la vía más
rápida para detectar una consulta degradada.

> Lo que sigue faltando es traza distribuida y métricas. Con el `requestId` se
> puede reconstruir el recorrido de una petición a mano; no hay latencias por
> tramo ni percentiles.

### Ajustes que ya aplica el código en producción

Con `NODE_ENV=production`, `packages/database` cambia automáticamente:

| Ajuste               | Desarrollo         | Producción                                      |
| -------------------- | ------------------ | ----------------------------------------------- |
| `synchronize`        | activado           | **desactivado**                                 |
| SSL a Postgres       | desactivado        | activado, verificando el certificado            |
| Pool de conexiones   | 10                 | 15 en analytics, 10 en el resto (`DB_POOL_MAX`) |
| `statement_timeout`  | sin límite         | 30 s                                            |
| `query_timeout`      | sin límite         | 60 s                                            |
| `lock_timeout`       | sin límite         | 10 s                                            |
| Transacción inactiva | sin límite         | se corta al minuto                              |
| Logging              | `query,error,warn` | `error,warn`, sin los parámetros de la consulta |

> Las migraciones (`migration:run:dist`) no tienen tope de tiempo, para que un
> índice sobre una tabla grande no se corte a medias, pero sí esperan un bloqueo
> 10 s como mucho: la versión anterior sigue sirviendo mientras se migra. Si
> salta, la migración se revierte entera y basta con repetir el comando.

### Purgas periódicas

Cada seis horas, en lotes para no bloquear la tabla:

| Servicio         | Tabla                                    | Se borra                                                                                                                   | Se desactiva con                       |
| ---------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Los que consumen | `processed_events`                       | Marcas de más de 30 días (`PROCESSED_EVENTS_RETENTION_DAYS`)                                                               | `PROCESSED_EVENTS_PURGE_ENABLED=false` |
| auth             | `email_verifications`, `password_resets` | Enlaces caducados hace más de 7 días                                                                                       | `AUTH_PURGE_ENABLED=false`             |
| auth             | `bloqueos_de_acceso`                     | Sin bloqueo vigente ni intentos en 30 días                                                                                 | `AUTH_PURGE_ENABLED=false`             |
| auth             | `audit_logs`                             | Registros de más de 365 días (`AUDIT_LOGS_RETENTION_DAYS`)                                                                 | `AUTH_PURGE_ENABLED=false`             |
| notification     | `notifications`                          | Leídas de más de 90 días (`NOTIFICATIONS_READ_RETENTION_DAYS`) y cualquiera de más de 365 (`NOTIFICATIONS_RETENTION_DAYS`) | `NOTIFICATIONS_PURGE_ENABLED=false`    |

Los días de retención que no son un entero positivo se ignoran y queda el valor
por defecto. Quien deba guardar la auditoría más tiempo por obligación legal
sube `AUDIT_LOGS_RETENTION_DAYS` antes del primer arranque.

> El certificado se verifica salvo `DATABASE_SSL_REJECT_UNAUTHORIZED=false`, y
> contra la CA de `DATABASE_CA_CERT` si se indica, que es lo que necesita una base
> gestionada con CA propia. El Postgres del compose no habla TLS y se conecta con
> `?sslmode=disable` en la URL (sección 3).

---

## 9. Problemas frecuentes

**Un servicio arranca y muere al instante**
`DATABASE_URL no está configurado` es el error más común: `createTypeOrmModuleOptions`
lanza si falta la variable. Revisar el `env_file` del contenedor.

**El gateway devuelve 503 en todas las rutas de un servicio**
El circuit breaker se ha abierto por fallos repetidos. Comprobar el servicio destino
y su `{SERVICIO}_SERVICE_URL`: dentro de Docker debe ser el nombre del contenedor,
no `localhost`.

**El gateway devuelve 504**
El backend tardó más que `PROXY_TIMEOUT_MS`. Suele ser una consulta lenta; buscar el
aviso de `maxQueryExecutionTime` en el log del servicio.

**Todas las rutas de un servicio devuelven 404 a través del gateway**
Se está llamando con la forma `{servicio}-service`. Hay que usar el nombre corto
(`/api/v1/core/...`), no `/api/v1/core-service/...`. Explicado en
[docs/API.md](docs/API.md#url-base-y-enrutado-del-gateway).

**Los eventos no llegan entre servicios**
Revisar la tabla `outbox_messages` del emisor: si hay filas en `PENDING` con
`attempts` creciendo y `last_error` relleno, el problema es la conexión a RabbitMQ.
Si están en `DEAD`, agotaron los reintentos. Un `last_error` que empieza por
`Ninguna cola recibe` quiere decir que el servicio que consume ese evento no
ha arrancado nunca contra este RabbitMQ, que es quien declara su cola: se
arranca y se devuelven las filas a la cola del relay con
`UPDATE outbox_messages SET status = 'PENDING', attempts = 0, next_attempt_at = NULL WHERE status = 'DEAD';`.

**El correo no sale**
`notification-service` necesita las `SMTP_*`. Con el buzón de Hostinger es
`smtp.hostinger.com`, puerto 465 y `SMTP_SECURE=true`; con Gmail hace falta una
contraseña de aplicación, no la del usuario.

**Los servicios no conectan a Postgres: `The server does not support SSL connections`**
Falta `?sslmode=disable` al final del `DATABASE_URL` (sección 3).

---

## Checklist de despliegue

Infraestructura:

- [ ] Postgres 16 con las 7 bases y un usuario acotado por servicio (sin `SUPERUSER`)
- [ ] Las 7 contraseñas `BEAUTYSPOT_<SERVICIO>_PASSWORD` definidas en el entorno
- [ ] Redis 7 con contraseña y AOF (si ya corría sin él, activarlo antes: §8)
- [ ] RabbitMQ 4 con usuario propio y panel no expuesto
- [ ] Nada de infraestructura accesible desde internet
- [ ] `infra/backup/backup.sh` en el cron de root, con `/etc/beautyspot/backup.env` y la clave de restic guardada fuera del servidor
- [ ] Un `infra/backup/ensayar.sh` terminado en «Ensayo correcto», y programado cada mes
- [ ] Monitor externo sobre `/api/health` y `infra/vigilancia/vigilar.sh` en el cron, con un `--probar` que llegó al móvil

Configuración:

- [ ] `NODE_ENV=production` en los 9 contenedores
- [ ] Secretos generados de nuevo (`JWT_SECRET`, `JWT_REFRESH_SECRET`, `INTERNAL_API_SECRET`)
- [ ] `JWT_SECRET` idéntico en gateway y auth-service
- [ ] `INTERNAL_API_SECRET` idéntico en los 8 servicios

Buena parte de esta lista la comprueba el propio arranque: **cada servicio
valida su configuración antes de construir la aplicación** y aborta con código de
salida 1 si algo falta. Con `NODE_ENV=production` además rechaza los secretos de
ejemplo —los que acaban en `change-in-production`, los de los `.env.test` y los
de menos de 32 caracteres—, de modo que un despliegue con los valores de
desarrollo no llega a levantar. Lo que **no** puede comprobar es que dos
servicios compartan el mismo valor: eso sigue siendo cosa de esta lista.

Los errores salen juntos, no de uno en uno:

```
El servicio no puede arrancar: la configuración tiene 2 problema(s).
  - JWT_SECRET conserva el valor de ejemplo ("...change-in-production")
  - DATABASE_URL no es una URL válida: "localhost:5433"
Revisa el .env del servicio contra su .env.example.
```

- [ ] `CORS_ORIGINS` con el dominio real
- [ ] `GATEWAY_URL` apuntando al gateway y `TRUST_PROXY=2` en el gateway

Despliegue:

- [ ] Las 9 imágenes de la versión, descargadas de GHCR (`IMAGENES` y `docker login ghcr.io`) o construidas desde la raíz del monorepo
- [ ] Migraciones aplicadas antes de arrancar
- [ ] Reverse proxy con HTTPS hacia el frontend (`infra/caddy/Caddyfile`) y `TRUST_PROXY=2` en el gateway
- [ ] El servidor cumple «El servidor» (§6): cortafuegos, SSH con clave, parches automáticos
- [ ] Verificaciones de la sección 7 completadas
- [ ] Copias de seguridad de las 7 bases programadas

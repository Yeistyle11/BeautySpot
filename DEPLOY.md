# Despliegue de BeautySpot en producción

Cómo poner BeautySpot en un servidor propio con Docker Compose: 8
microservicios NestJS, el frontend Next.js, PostgreSQL 16, Redis 7 y RabbitMQ 4,
en 12 contenedores definidos en `docker-compose.prod.yml`.

> Para el entorno de desarrollo local, ver [docs/SETUP.md](docs/SETUP.md).

## Primera instalación, de un vistazo

Se sigue de arriba abajo; cada paso remite a su sección.

1. Preparar el servidor: Docker, Caddy, cortafuegos y SSH (§1).
2. Tener las 9 imágenes de la versión: descargarlas de GHCR o construirlas (§2).
3. Rellenar el `.env` de la raíz y los `env/*.env` (§3).
4. Arrancar la infraestructura, aplicar las migraciones y arrancar el resto (§4).
5. Poner Caddy delante con HTTPS (§5).
6. Comprobar que todo responde (§6).
7. Programar las copias de seguridad y la vigilancia (§8).

La §7 explica cómo se comporta la aplicación en producción y la §9 recoge los
fallos más comunes. Al final hay un checklist.

---

## 1. El servidor

La VPS de Hostinger se gestiona con Terraform desde
[`infra/terraform/`](infra/terraform/README.md). Lo que sigue es lo que corre
dentro.

### Requisitos

| Componente | Versión | Notas                                                    |
| ---------- | ------- | -------------------------------------------------------- |
| Docker     | 24+     | Con Compose v2 (`docker compose`)                        |
| Caddy      | —       | Instalado en el host; pone el HTTPS (§5)                 |
| PostgreSQL | 16      | Va en el compose. Uno gestionado sirve si trae `pg_trgm` |
| Redis      | 7       | Va en el compose. Sesiones, cola de correo y rate limit  |
| RabbitMQ   | 4       | Va en el compose. Bus de eventos entre servicios         |

El servidor no necesita Node: todo lo que usa Node corre dentro de las imágenes.

Recursos orientativos para un solo nodo: 4 vCPU y 8 GB de RAM. Cada contenedor
lleva un tope de memoria (`mem_limit`): 2 GB Postgres, 384 MB Redis, 512 MB
RabbitMQ, 512 MB cada microservicio, 384 MB el gateway y 768 MB el frontend. Son
topes, no reservas: si un proceso se dispara, Docker mata ese contenedor (y
`restart` lo levanta) en vez de que el sistema elija a Postgres. Si
`docker stats` muestra un servicio rozando su tope de forma sostenida, se sube
el suyo.

RabbitMQ no ve su `mem_limit`: `infra/docker/rabbitmq/memoria.conf` le dice que
tiene 512 MB, y con eso frena a los publicadores al 60 % en vez de dejar que
Docker lo mate. Si se cambia su `mem_limit`, se cambia también ese fichero.

### Preparación

Cada punto con la orden que lo comprueba y lo que debe responder:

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
  cambiarlo, comprobar que se entra con la clave desde otra terminal.
- **Parches de seguridad automáticos.** `systemctl is-enabled unattended-upgrades`
  responde `enabled`. Si no: `sudo apt install unattended-upgrades`.
- **Zona horaria.** `timedatectl` muestra la del negocio: los crons de copias y
  vigilancia la usan.
- **Disco.** `df -h /` por debajo del 70 %: cada versión añade sus imágenes
  (`docker system df` dice cuánto ocupan) y la anterior se conserva como vuelta
  atrás.
- **El código.** El repositorio clonado en el servidor (las rutas de esta guía
  usan `/opt/beautyspot`). Hace falta aunque las imágenes vengan de GHCR: el
  compose, `infra/` y los scripts de copias salen de él.

---

## 2. Las imágenes

Son 9: los 8 servicios y el frontend. Lo normal es descargarlas de GHCR, donde
las publica la CI tras validar esa versión. La alternativa es construirlas en el
propio servidor.

El compose las busca como `<IMAGENES>-<servicio>:<VERSION>`, con las dos
variables del `.env` de la raíz:

| `IMAGENES`                                   | Origen                       |
| -------------------------------------------- | ---------------------------- |
| `ghcr.io/<usuario en minúsculas>/beautyspot` | Publicadas por la CI en GHCR |
| `beautyspot` (o sin definir)                 | Construidas en el servidor   |

### Descargarlas de GHCR

**Publicar una versión.** Desde el equipo de desarrollo, con `main` actualizado:

```bash
git tag v1.0.1
git push origin v1.0.1
```

La CI corre entera sobre ese commit y, si pasa, el job `publicar` sube las 9
imágenes como `ghcr.io/<usuario>/beautyspot-<servicio>:1.0.1` (el tag sin la
`v`). Hay que esperar a que el run termine en verde en la pestaña Actions.

El frontend lleva dentro del JavaScript `NEXT_PUBLIC_SITE_URL` y
`NEXT_PUBLIC_IMAGE_HOSTS`, que la CI toma de las variables del repositorio
(Settings → Secrets and variables → Actions → Variables). Sin definir,
`NEXT_PUBLIC_SITE_URL` vale `https://appbeautyspot.com`.

**En el servidor, una sola vez:**

1. En GitHub, Settings → Developer settings → Personal access tokens → Tokens
   (classic), crear uno con **solo** el permiso `read:packages`. GHCR no acepta
   los tokens de grano fino.
2. Iniciar sesión con él (el usuario es el de GitHub):

   ```bash
   docker login ghcr.io -u <usuario>
   ```

   Pide el token como contraseña y debe responder `Login Succeeded`.

3. En el `.env` de la raíz (§3), `IMAGENES=ghcr.io/<usuario en minúsculas>/beautyspot`.

**Para cada versión**, poner `VERSION=1.0.1` en el `.env` y:

```bash
docker compose -f docker-compose.prod.yml pull
```

Descarga las 9 imágenes de la aplicación y las de Postgres, Redis y RabbitMQ.

### Construirlas en el servidor

Los Dockerfile son multi-stage y **el contexto tiene que ser la raíz del
monorepo**, porque necesitan los workspaces `@beautyspot/*`. Cada uno hace su
`npm ci` (las versiones exactas del lockfile) y
`npx turbo run build --filter=@beautyspot/<paquete>`, que construye también los
paquetes compartidos. Nunca `cd services/auth-service && docker build .`: no
encontraría esos paquetes.

Las nueve, de una en una para que el build del frontend no se quede sin
memoria (con `VERSION` igual a la del `.env`):

```bash
VERSION=1.0.1
for s in api-gateway auth-service core-service booking-service payment-service \
         notification-service marketplace-service analytics-service; do
  docker build -f "services/$s/Dockerfile" -t "beautyspot-$s:$VERSION" .
done
docker build -f apps/frontend/Dockerfile \
  --build-arg NEXT_PUBLIC_SITE_URL=https://appbeautyspot.com \
  -t "beautyspot-frontend:$VERSION" .
```

En un servidor pequeño tarda bastante (decenas de minutos).

El frontend es el único que lleva `--build-arg`: Next fija en el build el
rewrite de `/api` hacia `GATEWAY_URL` y las `NEXT_PUBLIC_*`, así que el
`env_file` del contenedor llega tarde para ellas. `GATEWAY_URL` ya vale por
defecto `http://api-gateway:3000`; sin `NEXT_PUBLIC_SITE_URL` los enlaces y las
etiquetas Open Graph apuntarían a `localhost`. Si se usan hosts de imágenes
extra, se añade `--build-arg NEXT_PUBLIC_IMAGE_HOSTS=...`.

Turborepo solo entrega a cada tarea las variables declaradas en `turbo.json`, y
por eso la tarea `build` declara `GATEWAY_URL` y `NEXT_PUBLIC_*`. Una variable
nueva que el build del frontend tenga que ver va también ahí; si no, Turbo la
descarta en silencio.

`.dockerignore` deja fuera `env/*.env` y cualquier `.env`, así que los secretos
del servidor no acaban en las capas de la imagen.

---

## 3. Configuración

Dos niveles de ficheros, ninguno versionado (solo sus plantillas):

- **`.env` de la raíz** (plantilla `.env.prod.example`): lo que interpola el
  propio compose — `VERSION`, `IMAGENES` y las contraseñas de Postgres, Redis y
  RabbitMQ.
- **`env/<servicio>.env`** (plantillas `env/*.env.example`): uno por
  contenedor, montado con `env_file`. Detalles en [env/README.md](env/README.md).

```bash
cp .env.prod.example .env
for f in env/*.env.example; do cp -n "$f" "${f%.example}"; done
```

Después, rellenar todo lo que pone `CAMBIAR`. Las contraseñas del `.env` tienen
que coincidir con las de las URLs de los `env/*.env` (`DATABASE_URL`,
`RABBITMQ_URL`, `REDIS_PASSWORD`).

Dentro de la red de Docker los hosts son nombres de contenedor (`postgres`,
`redis`, `auth-service`…) y los puertos, los internos. La excepción son las URLs
públicas (`APP_URL`, `CORS_ORIGINS`, `NEXT_PUBLIC_SITE_URL`), que resuelve el
navegador.

### Generar secretos

```bash
# JWT_SECRET, JWT_REFRESH_SECRET, INTERNAL_API_SECRET
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Si el servidor no tiene Node, `openssl rand -base64 48` sirve igual.

Un valor distinto por secreto, nunca los de los `.env.example`, y fuera del
control de versiones (el `.gitignore` ya cubre los `.env` y `env/*.env`).

**Dos valores tienen que ser idénticos entre servicios**, y el arranque no puede
comprobarlo:

- `JWT_SECRET`: el mismo en los 8 servicios (el gateway y cada servicio
  verifican el token con él).
- `INTERNAL_API_SECRET`: el mismo en los 8.

`JWT_REFRESH_SECRET` solo lo lleva `auth-service` y debe ser distinto de
`JWT_SECRET`.

### Usuarios de base de datos

En el primer arranque del volumen, `infra/docker/postgres/init.sh` crea las 7
bases (`beautyspot_auth`, `beautyspot_core`, `beautyspot_booking`,
`beautyspot_payment`, `beautyspot_notification`, `beautyspot_marketplace`,
`beautyspot_analytics`), cada una con un usuario del mismo nombre, dueño solo de
su base y sin `SUPERUSER`, y revoca el `CONNECT` a `PUBLIC` para que un servicio
no pueda conectarse a la base de otro. El gateway no tiene base.

Las contraseñas salen de `BEAUTYSPOT_<SERVICIO>_PASSWORD` en el `.env`: **hay
que definir las siete**, porque sin ellas cada usuario queda con su propio nombre
como contraseña. El script solo corre con el volumen vacío: cambiarlas después
en el `.env` no tiene efecto (ver «Rotar un secreto», §8).

### Variables comunes a los servicios

| Variable                                     | Descripción                                                                                                      |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                   | **`production`** en los 9 contenedores: activa los ajustes de la §7                                              |
| `PORT`, `SERVICE_NAME`                       | Puerto de escucha y nombre del servicio                                                                          |
| `DATABASE_URL`                               | `postgresql://beautyspot_<servicio>:<clave>@postgres:5432/beautyspot_<servicio>?sslmode=disable`                 |
| `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD` | Redis. Es la única forma que lee el código: `REDIS_URL` se ignora                                                |
| `RABBITMQ_URL`                               | `amqp://<usuario>:<clave>@rabbitmq:5672`                                                                         |
| `JWT_SECRET`                                 | Igual en los 8                                                                                                   |
| `INTERNAL_API_SECRET`                        | Secreto de las rutas internas entre servicios. Igual en los 8                                                    |
| `CORS_ORIGINS`                               | Orígenes permitidos, separados por coma: el dominio real                                                         |
| `*_SERVICE_URL`                              | URL interna de los servicios a los que llama cada uno                                                            |
| `DB_POOL_MAX`                                | Opcional. Conexiones a Postgres del servicio (15 en analytics y 10 en el resto: suman 75 de las 100 de Postgres) |

`?sslmode=disable` hace falta porque el Postgres del compose no habla TLS y, con
`NODE_ENV=production`, el ORM lo exige. Con un Postgres gestionado fuera del
host se quita, y se usan `DATABASE_CA_CERT` (CA propia del proveedor) o, solo si
no hay otro remedio, `DATABASE_SSL_REJECT_UNAUTHORIZED=false`.

Por Redis pasa la cola de correo, y un correo de confirmación o de
restablecimiento lleva su enlace con el token en claro: quien lea esa cola puede
tomar cualquier cuenta. Por eso Redis no se publica y su contraseña es propia de
cada despliegue.

### Variables propias de cada servicio

**api-gateway (3000)**

| Variable                                                                                                                                | Descripción                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `TRUST_PROXY`                                                                                                                           | **`2`**: proxies delante del gateway (Caddy y el rewrite de Next). Obligatorio en producción                  |
| `COOKIE_DOMAIN`                                                                                                                         | **Vacío**: las cookies quedan atadas al host exacto. El dominio padre solo haría falta con varios subdominios |
| `JWT_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`                                                                                              | Los mismos que en `auth-service`: el gateway calcula con ellos la vida de cada cookie                         |
| `RATE_LIMIT_AUTH_MAX`, `RATE_LIMIT_PUBLIC_BOOKING_MAX`, `RATE_LIMIT_UPLOADS_MAX`, `RATE_LIMIT_GENERAL_MAX`, `RATE_LIMIT_WINDOW_SECONDS` | Opcionales. Sin definir valen 5, 5, 30 y 100 peticiones por ventana de 60 s                                   |

`TRUST_PROXY` tiene que ser exactamente el número de saltos: con uno menos, el
rate limit por IP mete a todos los usuarios en una sola cuota; con uno más,
cualquiera elige su IP en `X-Forwarded-For` y se salta el límite. Si el proxy
mandara `/api` directo al gateway, sería `1`.

**auth-service (3001)**

| Variable                 | Descripción                                       |
| ------------------------ | ------------------------------------------------- |
| `JWT_REFRESH_SECRET`     | Firma del refresh token, distinta de `JWT_SECRET` |
| `JWT_EXPIRES_IN`         | `15m`                                             |
| `JWT_REFRESH_EXPIRES_IN` | `7d`                                              |
| `BCRYPT_SALT_ROUNDS`     | `12`                                              |

**core-service (3002)**: imágenes que suben los negocios

| Variable       | Descripción                                                                 |
| -------------- | --------------------------------------------------------------------------- |
| `MEDIA_DRIVER` | `disco` (por defecto) o `s3`                                                |
| `MEDIA_DIR`    | Carpeta de las imágenes con `disco`: `/data/media`, el volumen `media_data` |

Con `MEDIA_DRIVER=s3` las imágenes van a un bucket compatible con S3 (AWS,
Cloudflare R2, MinIO): `AWS_S3_BUCKET`, `AWS_ACCESS_KEY_ID`,
`AWS_SECRET_ACCESS_KEY`, `AWS_REGION` (`auto` en R2) y, para R2 o MinIO,
`AWS_ENDPOINT`. El bucket no necesita ser público: las imágenes las sirve la app
en `/media/…`. Para cambiar de almacén hay que copiar antes los archivos, con la
misma estructura de carpetas.

**notification-service (3005)**: correo saliente

| Variable     | Descripción                                                       |
| ------------ | ----------------------------------------------------------------- |
| `SMTP_HOST`  | Servidor SMTP (la plantilla trae `smtp.hostinger.com`)            |
| `SMTP_PORT`  | `465` con `SMTP_SECURE=true`, o `587` con `SMTP_SECURE=false`     |
| `SMTP_USER`  | Usuario                                                           |
| `SMTP_PASS`  | Contraseña o clave de aplicación (en Gmail, de aplicación)        |
| `EMAIL_FROM` | Remitente, p. ej. `BeautySpot <noreply@…>`                        |
| `APP_URL`    | URL pública del **frontend**, usada en los enlaces de los correos |

`APP_URL` no es la del gateway: `/verify-email` y `/reset-password` las sirve el
frontend, y apuntando al API quien abra el correo recibe un 404.

**frontend (8080)**

| Variable                  | Descripción                                             |
| ------------------------- | ------------------------------------------------------- |
| `GATEWAY_URL`             | `http://api-gateway:3000`: adónde reenvía Next `/api/*` |
| `NEXT_PUBLIC_SITE_URL`    | URL pública. Se fija al construir la imagen (§2)        |
| `NEXT_PUBLIC_IMAGE_HOSTS` | Hosts extra permitidos para optimizar imágenes. Ídem    |

---

## 4. Primer arranque

Las migraciones **no se aplican solas** al arrancar, y un servicio con
migraciones pendientes se niega a arrancar (§7). El orden es: infraestructura,
migraciones, resto.

```bash
cd /opt/beautyspot

# 1. Postgres, Redis y RabbitMQ, esperando a que estén healthy
docker compose -f docker-compose.prod.yml up -d --wait postgres redis rabbitmq

# 2. Las migraciones de los 7 servicios con base de datos
for s in auth core booking payment notification marketplace analytics; do
  docker compose -f docker-compose.prod.yml run --rm --no-deps \
    "$s-service" npm run migration:run:dist
done

# 3. Todo lo demás
docker compose -f docker-compose.prod.yml up -d --wait
```

El último comando debe terminar con los 12 contenedores `Healthy`. Si alguno no
arranca, su log (`docker compose -f docker-compose.prod.yml logs <servicio>`)
dice qué falla.

Cada migración corre dentro de la imagen de su servicio, con su `env_file` y en
la red de Docker. `migration:run:dist` aplica con `node` las migraciones
compiladas en `dist/`; la imagen no lleva dependencias de desarrollo, así que
`migration:run` (la variante con ts-node) no funciona en ella.

Los `depends_on` esperan a `service_healthy`: el gateway no arranca hasta que
los 7 servicios responden en su `/health`, y el frontend espera al gateway. Los
microservicios arrancan en paralelo; entre ellos se hablan por RabbitMQ y los
eventos pasan por un outbox, que reintenta si el consumidor aún no ha declarado
su cola.

Puntos a tener en cuenta:

- **Solo el gateway y el frontend publican puertos, y solo en `127.0.0.1`.**
  Postgres, Redis, RabbitMQ (incluido su panel, el 15672) y los 7 microservicios
  no son accesibles desde fuera del host.
- **`pg_trgm`.** La migración `BusquedaDeClientes` de core hace
  `CREATE EXTENSION IF NOT EXISTS "pg_trgm"`, que exige superusuario. Con un
  Postgres gestionado y un usuario por base, hay que habilitar la extensión
  antes desde la consola del proveedor.
- **Las migraciones esperan un bloqueo 10 s como mucho**, pero no tienen tope de
  tiempo de ejecución. Si salta el bloqueo, la migración se revierte entera y
  basta con repetir el comando.

---

## 5. Reverse proxy y TLS

Todo el tráfico entra por el **frontend** (`127.0.0.1:8080`), que reenvía
`/api/*` al gateway por la red de Docker; por eso el navegador y la API
comparten origen y no hay CORS entre ellos. El gateway publica su puerto en el
loopback solo para diagnosticar desde el propio servidor.

[Caddy](https://caddyserver.com) obtiene y renueva solo el certificado de
Let's Encrypt, redirige HTTP a HTTPS y envía `X-Forwarded-For`,
`X-Forwarded-Proto` y `Host`. Su configuración está versionada en
`infra/caddy/Caddyfile` (cambiar el dominio en sus dos bloques si no es
`appbeautyspot.com`):

```bash
sudo cp infra/caddy/Caddyfile /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

`validate` debe terminar en `Valid configuration`; si no, no se recarga. El
archivo del repo es la fuente: un cambio se hace ahí y se vuelve a copiar.

El certificado es uno por host, sin wildcard: el negocio se resuelve desde el
token, no por subdominio.

---

## 6. Verificación

```bash
# Salud del conjunto, desde el servidor: {"status":"healthy",…}
curl -s http://127.0.0.1:3000/health

# Desglose por servicio (con el INTERNAL_API_SECRET del gateway)
curl -s -H "x-internal-secret: <INTERNAL_API_SECRET>" \
  http://127.0.0.1:3000/health/detalle

# Desde fuera: el gateway responde y enruta
curl -s https://appbeautyspot.com/api/health
curl -s https://appbeautyspot.com/api/v1/core/public/businesses
```

Comprobaciones manuales:

- [ ] `/health/detalle` muestra los 7 servicios y Redis en `healthy`.
- [ ] Login y navegación por el dashboard.
- [ ] Un negocio publicado se ve en el marketplace público.
- [ ] Una reserva pública crea la cita y llega el correo de confirmación.
- [ ] Subir una foto desde el panel y verla.
- [ ] La tabla `outbox_messages` de auth, core, booking, payment y marketplace
      no acumula filas en `PENDING` (si crecen, el relay no está publicando).
- [ ] Postgres, Redis y RabbitMQ (y su panel) **no** son accesibles desde
      internet.

---

## 7. Cómo se comporta en producción

### Esquema y migraciones

Con `NODE_ENV=production`, `synchronize` de TypeORM está apagado
(`packages/database/src/config/typeorm.config.ts`): el esquema lo crean
**solo** las migraciones de cada servicio (`src/migrations/`, la primera es
`InitialSchema`). Nunca se aplican al arrancar (`migrationsRun: false`); se
lanzan como en la §4.

Al arrancar, cada servicio compara las migraciones compiladas en su
`dist/migrations` con la tabla `migrations` y, si falta alguna, no arranca:

```
No se pudo iniciar el servicio: Hay 1 migración(es) sin aplicar: DevolucionParcial1700000000022.
Aplícalas con `npm run migration:run:dist` antes de arrancar (DEPLOY.md).
```

El contenedor no llega a `healthy` y `up -d --wait` lo dice.

Cada servicio tiene un `schema-migrations.int-test.ts` que crea el esquema solo
con las migraciones y comprueba que a `synchronize` no le queda nada pendiente:
es lo que garantiza en CI que las migraciones y las entidades coinciden.

### Validación del entorno

Cada servicio valida su configuración antes de arrancar y aborta si algo falta.
Con `NODE_ENV=production` rechaza además los secretos de ejemplo (los que acaban
en `change-in-production`, los de los `.env.test` y los de menos de 32
caracteres, lo que incluye el `CAMBIAR` de las plantillas). Los errores salen
juntos:

```
El servicio no puede arrancar: la configuración tiene 2 problema(s).
  - JWT_SECRET conserva el valor de ejemplo ("...change-in-production")
  - DATABASE_URL no es una URL válida: "localhost:5433"
Revisa el .env del servicio contra su .env.example.
```

Lo que no puede comprobar es que dos servicios compartan el mismo secreto (§3).

### Ajustes de base de datos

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
| Consulta lenta       | —                  | aviso en el log a partir de 1 s                 |

Las migraciones no tienen `statement_timeout` ni `query_timeout`, para que un
índice sobre una tabla grande no se corte a medias.

### Sesión y cookies

El gateway convierte los tokens que emite `auth-service` en cookies y los quita
del cuerpo, así que el JavaScript de la página no ve la credencial:

| Cookie       | Contenido                            | `httpOnly` | Ruta                   |
| ------------ | ------------------------------------ | ---------- | ---------------------- |
| `bs_access`  | Access token                         | Sí         | `/`                    |
| `bs_refresh` | Refresh token                        | Sí         | `/api/v1/auth/refresh` |
| `bs_session` | Rol, negocio y caducidad (sin token) | **No**     | `/`                    |

`bs_session` no es una credencial: solo le dice a la interfaz con qué permisos
entra el usuario. Quien decide es el backend. `secure` se activa solo con
`NODE_ENV=production`.

Contra CSRF hay dos barreras: `SameSite=Lax` y `CsrfOriginGuard`, que rechaza
las mutaciones autenticadas por cookie cuyo `Origin` no esté en `CORS_ORIGINS`.
Un cliente que no sea navegador puede seguir usando `Authorization: Bearer`.

### Salud

Los 8 servicios exponen `GET /health`, público. Los 7 microservicios comprueban
Postgres (`SELECT 1`), Redis (`PING`) y RabbitMQ, y responden **200 si todo está
arriba y 503 si algo falla**. El del gateway consulta el `/health` de los siete
y su Redis, y responde **200 `healthy` o 503 `degraded`** sin decir quién falla;
el desglose está en `/health/detalle`, detrás del secreto interno.

Los 9 Dockerfile declaran `HEALTHCHECK`: los servicios contra su `/health`, el
frontend contra `/`.

### Logs

Con `NODE_ENV=production` cada línea es un JSON con `nivel`, `hora`, `contexto`,
`mensaje` y **`requestId`**. El `requestId` nace en el gateway (o se respeta si
llega en `x-request-id`), viaja a los servicios en esa cabecera y se devuelve al
cliente, así que basta para seguir una petición por todos los servicios:

```bash
docker compose -f docker-compose.prod.yml logs -f api-gateway

# todo lo que ocurrió en una petición concreta, en todos los servicios
docker compose -f docker-compose.prod.yml logs --no-log-prefix \
  | grep '"requestId":"<id>"'
```

Docker los guarda en `json-file` con rotación: 5 archivos de 20 MB por
contenedor (ancla `x-logging` del compose). Lo anterior se pierde; para
conservarlo hay que enviarlo a un agregador. No hay trazas distribuidas ni
métricas.

### Purgas periódicas

Cada seis horas, en lotes:

| Servicio         | Tabla                                    | Se borra                                                                                                                   | Se desactiva con                       |
| ---------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Los que consumen | `processed_events`                       | Marcas de más de 30 días (`PROCESSED_EVENTS_RETENTION_DAYS`)                                                               | `PROCESSED_EVENTS_PURGE_ENABLED=false` |
| auth             | `email_verifications`, `password_resets` | Enlaces caducados hace más de 7 días                                                                                       | `AUTH_PURGE_ENABLED=false`             |
| auth             | `bloqueos_de_acceso`                     | Sin bloqueo vigente ni intentos en 30 días                                                                                 | `AUTH_PURGE_ENABLED=false`             |
| auth             | `audit_logs`                             | Registros de más de 365 días (`AUDIT_LOGS_RETENTION_DAYS`)                                                                 | `AUTH_PURGE_ENABLED=false`             |
| notification     | `notifications`                          | Leídas de más de 90 días (`NOTIFICATIONS_READ_RETENTION_DAYS`) y cualquiera de más de 365 (`NOTIFICATIONS_RETENTION_DAYS`) | `NOTIFICATIONS_PURGE_ENABLED=false`    |

Un valor de retención que no sea un entero positivo se ignora. Quien deba
guardar la auditoría más tiempo sube `AUDIT_LOGS_RETENTION_DAYS` antes del primer
arranque.

---

## 8. Operación

### Copias de seguridad

`infra/backup/backup.sh` vuelca las 7 bases con `pg_dump -Fc`, empaqueta las
imágenes de los negocios (volumen `media_data`) y lo sube todo **cifrado a un
bucket fuera del servidor** (Cloudflare R2, S3 o compatible) con
[restic](https://restic.net). Retención: 7 copias diarias, 4 semanales y 12
mensuales.

**Puesta en marcha, una vez.** En el servidor, como root:

1. Instalar restic:

   ```bash
   apt install -y restic
   restic version        # debe imprimir "restic 0.16" o superior
   ```

2. Crear el bucket en el proveedor y una clave de acceso limitada a ese bucket.

3. Crear la configuración a partir de la plantilla y rellenarla:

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

6. Programarla cada noche y el ensayo cada mes (`crontab -e` como root):

   ```cron
   30 3 * * * /opt/beautyspot/infra/backup/backup.sh >> /var/log/beautyspot-backup.log 2>&1
   0 5 1 * * /opt/beautyspot/infra/backup/ensayar.sh >> /var/log/beautyspot-backup.log 2>&1
   ```

**Ensayo.** `infra/backup/ensayar.sh` descarga la última copia, la restaura en un
Postgres desechable (no toca producción) y cuenta las filas de una tabla de cada
base. Si no termina con «Ensayo correcto», las copias no sirven y hay que
averiguar por qué antes de necesitar una.

**Restaurar.** `infra/backup/restaurar.sh [instantánea] [piezas…]` restaura con
`pg_restore --clean --if-exists --single-transaction`: reemplaza lo que haya y,
si algo falla, deja la base como estaba. Sin argumentos restaura la última copia
entera. Antes, detener los servicios que escriben en esas bases:

```bash
docker compose -f docker-compose.prod.yml stop core-service booking-service
infra/backup/restaurar.sh latest core booking
docker compose -f docker-compose.prod.yml start core-service booking-service
```

Las piezas son `auth core booking payment notification marketplace analytics`
y `media`. Las instantáneas se listan con `restic snapshots`.

**Lo que no se respalda:**

- **Redis** guarda las sesiones y la cola de correos, y persiste en su volumen
  con AOF (`appendfsync everysec`). Si se pierde el volumen, todos vuelven a
  iniciar sesión y se pierden los correos en cola, pero no datos de negocio.
- **RabbitMQ** solo lleva mensajes en tránsito. Lo que hay que vigilar es que su
  cola de fallidos no acumule mensajes (`tools/dlq`).

### Vigilancia

Dos piezas, porque cada una ve lo que la otra no:

- **Desde fuera, un monitor de disponibilidad** (UptimeRobot, Better Stack o
  similar; el plan gratuito basta) que pida cada 5 minutos
  `https://<dominio>/api/health` y avise si no responde `200`. Es lo único que
  avisa si se cae el servidor entero, y como el gateway responde `503` cuando
  falla un servicio o Redis, avisa también de eso.
- **Dentro del servidor, `infra/vigilancia/vigilar.sh`** cada 15 minutos.
  Revisa el disco, los contenedores parados o no sanos, los eventos atascados o
  `DEAD` en el outbox de las 5 bases que lo tienen, la cola de fallidos de
  RabbitMQ, la caducidad del certificado y que haya una copia de seguridad de
  las últimas 26 horas. Avisa al móvil por [ntfy](https://ntfy.sh) una vez por
  problema nuevo, lo recuerda cada 6 horas mientras siga y avisa cuando se
  resuelve.

Puesta en marcha de `vigilar.sh`, un paso cada vez:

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

5. Programarlo (`sudo crontab -e`):

   ```cron
   */15 * * * * /opt/beautyspot/infra/vigilancia/vigilar.sh >> /var/log/beautyspot-vigilancia.log 2>&1
   ```

### Actualizar a una versión nueva

Cada versión lleva su propia etiqueta, así que las imágenes de la anterior se
quedan en el servidor y volver a ella es cuestión de segundos.

1. Anotar la versión que corre ahora; es a la que se volvería:

   ```bash
   grep ^VERSION= .env
   ```

2. Copia de seguridad **antes** de migrar:

   ```bash
   sudo infra/backup/backup.sh
   ```

   Debe terminar con `Copia terminada`. Si falla, no se sigue.

3. Traer el código, poner la versión nueva en `VERSION=` del `.env` y tener sus
   9 imágenes (§2):

   ```bash
   git pull origin main
   docker compose -f docker-compose.prod.yml pull   # con GHCR; si no, construirlas
   ```

4. Revisar si la versión añade variables a las plantillas `env/*.env.example` y
   copiarlas a los `env/*.env`: los ficheros reales no se actualizan con el
   código.

5. Aplicar las migraciones con las imágenes nuevas y arrancar: los pasos 2 y 3
   de la §4.

6. Comprobar la §6. Si algo va mal, volver atrás.

Las imágenes viejas ocupan disco. Cuando una versión lleva unos días estable, se
borran las de dos versiones atrás:

```bash
docker images --format '{{.Repository}}:{{.Tag}}' | grep 'beautyspot-.*:<versión vieja>$' | xargs docker rmi
```

### Volver a la versión anterior

**Lo normal: solo el código.** La versión anterior arranca aunque la base tenga
ya las migraciones de la nueva: el arranque exige que estén aplicadas las suyas,
no que no haya más. Basta con devolver `VERSION=` del `.env` al valor anotado y:

```bash
docker compose -f docker-compose.prod.yml up -d --wait
```

Debe terminar con todos `Healthy`. Funciona mientras las migraciones nuevas solo
**añadan** (tablas, columnas que admiten nulo, índices), que es como se
escriben. No se usa `migration:revert`: una reversión no recupera datos.

**Si la migración rompió datos** que la versión anterior necesita, hay que
volver también la base a la copia del paso 2. Se pierde lo registrado desde
entonces, así que antes hay que anotar qué citas y pagos entraron en ese rato:

```bash
docker compose -f docker-compose.prod.yml stop api-gateway frontend
sudo infra/backup/restaurar.sh               # la última copia, todas las bases
# VERSION= del .env a la anterior
docker compose -f docker-compose.prod.yml up -d --wait
```

Parar el gateway primero impide que entre nada nuevo mientras se restaura.

### Rotar un secreto

Se rota cuando un secreto puede haberse filtrado y, por higiene, una vez al año.

Los tres secretos de la aplicación admiten una **variable `_ANTERIOR`** durante
el cambio: se firma y se envía siempre con el actual, y se acepta también lo
firmado o enviado con el anterior, así que nadie se queda fuera. El arranque
valida el anterior con las mismas reglas y rechaza que sea igual al actual.

| Secreto               | Archivos `env/` que lo llevan | Espera antes de retirar el anterior      |
| --------------------- | ----------------------------- | ---------------------------------------- |
| `JWT_SECRET`          | los 8 servicios               | 15 min (`JWT_EXPIRES_IN`)                |
| `JWT_REFRESH_SECRET`  | solo `auth-service.env`       | 7 días (`JWT_REFRESH_EXPIRES_IN`)        |
| `INTERNAL_API_SECRET` | los 8 servicios               | ninguna: en cuanto los 8 estén `healthy` |

Pasos, un secreto cada vez:

1. Generar el nuevo valor (§3) y anotarlo.

2. En **cada** archivo de la tabla, poner el nuevo en `<SECRETO>=` y el que había
   en una línea `<SECRETO>_ANTERIOR=`:

   ```bash
   JWT_SECRET=<nuevo>
   JWT_SECRET_ANTERIOR=<el que había>
   ```

3. Recrear los contenedores para que lean el entorno nuevo:

   ```bash
   docker compose -f docker-compose.prod.yml up -d --wait
   ```

   Debe terminar con todos `Healthy`. Si alguno no arranca, su log dice qué
   variable falla.

4. Esperar lo que indica la tabla.

5. Borrar las líneas `<SECRETO>_ANTERIOR` y repetir el paso 3.

Con `INTERNAL_API_SECRET` el orden de reinicio no importa: un servicio que llama
con el nuevo a otro que aún no lo conoce recibe `INTERNAL_SECRET_REJECTED` y
repite con el anterior.

**Lo que no tiene `_ANTERIOR`** se cambia con un corte breve:

- **Contraseñas de Postgres.** Las del `.env` solo se aplican al crear el
  volumen, así que en un servidor en marcha se cambian en la base:

  ```bash
  docker compose -f docker-compose.prod.yml exec postgres \
    psql -U "<POSTGRES_USER del .env>" -c "ALTER USER beautyspot_core PASSWORD '<nueva>'"
  ```

  Debe responder `ALTER ROLE`. Después se pone la misma en
  `BEAUTYSPOT_CORE_PASSWORD` (`.env`) y en el `DATABASE_URL` de
  `env/core-service.env`, y se recrea ese servicio. Una base cada vez.

- **RabbitMQ.** `RABBITMQ_PASSWORD` también se aplica solo al crear el volumen.
  Primero se cambia en el broker:

  ```bash
  docker compose -f docker-compose.prod.yml exec rabbitmq \
    rabbitmqctl change_password "<RABBITMQ_USER del .env>" '<nueva>'
  ```

  Debe responder `Changing password for user …`. Después, la nueva va en
  `RABBITMQ_PASSWORD` (`.env`) y en el `RABBITMQ_URL` de los `env/*.env`, y
  `up -d --wait`.

- **Redis** lee la contraseña en cada arranque: basta con cambiar
  `REDIS_PASSWORD` en `.env` y en los `env/*.env`, y `up -d --wait`. Con AOF las
  sesiones se conservan.

### Subir de versión la infraestructura

Postgres, Redis y RabbitMQ van fijados a una versión concreta en los tres
compose (`docker-compose.yml`, `.test.yml`, `.prod.yml`) y en
`.github/workflows/tests.yml`; la de Postgres también en
`infra/backup/ensayar.sh`. Subir un parche (`16.16` → `16.17`) es cambiar el
número en todos esos sitios y `up -d --wait`. Los saltos mayores piden más:

- **Postgres (16 → 17).** La versión nueva no arranca sobre el volumen viejo. Se
  hace con la copia: primero un `ensayar.sh` con la imagen nueva, después
  `backup.sh`, parar todo, crear un volumen nuevo con la versión nueva y
  `restaurar.sh` en él.
- **RabbitMQ (salto mayor).** Leer antes sus notas de versión. El salto desde
  una 3.13 con mensajes está en el último apartado de esta sección.
- **Redis (7.4 → 8).** Lee el AOF de la 7, pero cambia la licencia y algún
  comportamiento: leer sus notas de versión antes.

### Procedimientos para un servidor que ya estaba en marcha

En una instalación nueva no hacen falta. Sobre un servidor desplegado con una
configuración anterior, se hacen **una sola vez, antes** de arrancar la versión
nueva.

**Redis sin AOF.** El compose arranca Redis con `--appendonly yes`. Si el Redis
que corre se levantó sin él, recrearlo puede arrancarlo vacío y cerrar la sesión
de todos. Para evitarlo:

1. Activar AOF en caliente (escribe el archivo con lo que hay en memoria):

   ```bash
   docker compose -f docker-compose.prod.yml exec redis \
     redis-cli -a "<REDIS_PASSWORD del .env>" CONFIG SET appendonly yes
   ```

   Debe responder `OK`. La contraseña va escrita porque ese contenedor aún no
   tiene `REDISCLI_AUTH`.

2. Repetir hasta que diga `aof_rewrite_in_progress:0`:

   ```bash
   docker compose -f docker-compose.prod.yml exec redis \
     redis-cli -a "<REDIS_PASSWORD del .env>" INFO persistence \
     | grep aof_rewrite_in_progress
   ```

3. Desplegar con normalidad. Redis arranca leyendo el AOF.

**Volumen de imágenes de root.** Los contenedores corren como el usuario `node`
(uid 1000). Un volumen `media_data` nuevo ya nace suyo, pero uno que sea de root
impide a core guardar imágenes. Se arregla así:

1. Averiguar el nombre del volumen (lleva delante el nombre del proyecto):

   ```bash
   docker volume ls | grep media_data
   ```

   Sale una línea como `local  beautyspot_media_data`.

2. Cambiarle el dueño, con ese nombre (no imprime nada si va bien):

   ```bash
   docker run --rm -v beautyspot_media_data:/m alpine chown -R 1000:1000 /m
   ```

3. Tras desplegar, subir una foto desde el panel y comprobar que se ve.

**Colas que ya nadie escucha.** Una cola sin consumidor sigue enlazada al
exchange y acumula eventos sin fin. Hay que borrar las que el código no declara;
hoy, `marketplace.core.client.merged`:

```bash
docker compose -f docker-compose.prod.yml exec rabbitmq \
  rabbitmqctl delete_queue marketplace.core.client.merged
```

Si la cola no existe, `rabbitmqctl` lo dice y no pasa nada.

**RabbitMQ 3.13 sobre un volumen con mensajes.** El compose fija
`hostname: rabbitmq` porque RabbitMQ guarda sus datos en `rabbit@<hostname>`.
Un volumen creado sin ese nombre arranca como nodo vacío (los servicios vuelven
a declarar sus colas, pero se pierden los mensajes que hubiera). Si hay que
conservarlos, el salto a 4.x solo se puede hacer desde 3.13, con todas las
_feature flags_ activadas y las colas clásicas en formato 2 (la 4.x no lee el
1). Antes de cambiar la imagen:

```bash
docker compose -f docker-compose.prod.yml exec rabbitmq rabbitmqctl set_policy --apply-to queues colas-v2 ".*" '{"queue-version":2}'
docker compose -f docker-compose.prod.yml exec rabbitmq rabbitmqctl enable_feature_flag all
docker compose -f docker-compose.prod.yml exec rabbitmq rabbitmq-diagnostics check_if_any_deprecated_features_are_used
```

La política convierte las colas en caliente; la última orden debe terminar sin
listar nada. Después, `up -d --wait rabbitmq` con la 4.x y:

```bash
docker compose -f docker-compose.prod.yml exec rabbitmq rabbitmqctl list_queues name messages
docker compose -f docker-compose.prod.yml exec rabbitmq rabbitmqctl clear_policy colas-v2
docker compose -f docker-compose.prod.yml exec rabbitmq rabbitmqctl enable_feature_flag all
```

La primera debe mostrar los mismos mensajes que antes del salto. Los eventos que
el outbox aún no había publicado salen al volver el broker.

---

## 9. Problemas frecuentes

**Un servicio arranca y muere al instante.**
Su log dice por qué: `la configuración tiene N problema(s)` (falta una variable
o conserva un valor de ejemplo, §7), `DATABASE_URL no está configurado` (revisar
su `env_file`) o `migración(es) sin aplicar` (§4).

**Los servicios no conectan a Postgres: `The server does not support SSL connections`.**
Falta `?sslmode=disable` al final del `DATABASE_URL` (§3).

**El gateway devuelve 503 en todas las rutas de un servicio.**
El circuit breaker se ha abierto por fallos repetidos. Comprobar el servicio y su
`*_SERVICE_URL` en `env/api-gateway.env`: debe ser el nombre del contenedor, no
`localhost`.

**El gateway devuelve 504.**
El servicio tardó más de 10 s (`PROXY_TIMEOUT_MS`). Suele ser una consulta lenta:
buscar el aviso de consulta lenta en el log del servicio.

**Toda la API responde 500 aunque el gateway está sano.**
La imagen del frontend se construyó sin `GATEWAY_URL` y reenvía `/api` a
`localhost:3000`. Revisar que `turbo.json` declara la variable en la tarea
`build` y reconstruir la imagen (§2).

**Los eventos no llegan entre servicios.**
Revisar la tabla `outbox_messages` del emisor. Filas en `PENDING` con `attempts`
creciendo y `last_error` relleno: falla la conexión a RabbitMQ. Filas en `DEAD`:
agotaron los reintentos. Un `last_error` que empieza por `Ninguna cola recibe`
significa que el servicio que consume ese evento no ha arrancado nunca contra
este RabbitMQ, y es él quien declara su cola. Se arranca y se devuelven las
filas al relay:

```sql
UPDATE outbox_messages SET status = 'PENDING', attempts = 0, next_attempt_at = NULL WHERE status = 'DEAD';
```

**El correo no sale.**
`notification-service` necesita las `SMTP_*` (§3). Con Hostinger:
`smtp.hostinger.com`, puerto 465 y `SMTP_SECURE=true`; con Gmail hace falta una
contraseña de aplicación.

**Los enlaces de los correos dan 404.**
`APP_URL` apunta al gateway en vez de al frontend (§3).

---

## Checklist de despliegue

Servidor:

- [ ] Cortafuegos, SSH solo con clave y parches automáticos (§1)
- [ ] Caddy con HTTPS hacia el frontend (`infra/caddy/Caddyfile`, §5)

Configuración:

- [ ] `.env` de la raíz con `VERSION`, `IMAGENES` y todas las contraseñas
- [ ] Las 7 `BEAUTYSPOT_<SERVICIO>_PASSWORD` definidas antes del primer arranque
- [ ] `NODE_ENV=production` en los 9 contenedores
- [ ] Secretos generados (`JWT_SECRET`, `JWT_REFRESH_SECRET`, `INTERNAL_API_SECRET`)
- [ ] `JWT_SECRET` e `INTERNAL_API_SECRET` idénticos en los 8 servicios
- [ ] `CORS_ORIGINS` y `APP_URL` con el dominio real
- [ ] `TRUST_PROXY=2` y `COOKIE_DOMAIN` vacío en el gateway

Despliegue:

- [ ] Las 9 imágenes de la versión, de GHCR (`docker login ghcr.io`) o construidas desde la raíz
- [ ] Migraciones aplicadas antes de arrancar (§4)
- [ ] Los 12 contenedores `Healthy` y las comprobaciones de la §6 hechas
- [ ] Postgres, Redis y RabbitMQ no accesibles desde internet

Operación:

- [ ] `backup.sh` en el cron de root, con `/etc/beautyspot/backup.env` y la clave de restic guardada fuera del servidor
- [ ] Un `ensayar.sh` terminado en «Ensayo correcto», y programado cada mes
- [ ] Monitor externo sobre `/api/health`
- [ ] `vigilar.sh` en el cron, con un `--probar` que llegó al móvil

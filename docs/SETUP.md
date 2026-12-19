# Puesta en marcha del entorno de desarrollo

Cómo tener BeautySpot corriendo en local: los 8 microservicios NestJS, el
frontend Next.js y la infraestructura (PostgreSQL, Redis, RabbitMQ). Para
producción, ver [../DEPLOY.md](../DEPLOY.md).

## Requisitos

| Herramienta | Versión                         | Comprobar con            |
| ----------- | ------------------------------- | ------------------------ |
| Node.js     | 26.12.1 (`.nvmrc`)              | `node --version`         |
| npm         | 11.x (`packageManager` 11.20.0) | `npm --version`          |
| Docker      | con Compose v2                  | `docker compose version` |
| Git         | —                               | `git --version`          |

Docker solo levanta la infraestructura; los servicios y el frontend corren en el
host.

## 1. Instalar

```bash
git clone https://github.com/Yeistyle11/BeautySpot.git
cd BeautySpot
npm install --legacy-peer-deps   # sin el flag falla la resolución de peers
```

## 2. Levantar la infraestructura

```bash
npm run docker:up
docker compose ps                # los tres deben quedar «healthy»
```

| Contenedor | Puerto en el host | Credenciales                   |
| ---------- | ----------------- | ------------------------------ |
| PostgreSQL | **5433**          | `postgres` / `postgres`        |
| Redis      | 6379              | contraseña `redis123`          |
| RabbitMQ   | 5672 / 15672      | `beautyspot` / `beautyspot123` |

Postgres se publica en 5433 para no chocar con una instalación local en 5432.
En el primer arranque del volumen, `infra/docker/postgres/init.sh` crea las 7
bases y un usuario por servicio, dueño solo de la suya. Panel de RabbitMQ en
<http://localhost:15672>. Más detalle en [DOCKER.md](DOCKER.md).

## 3. Variables de entorno

Cada servicio lee su propio `.env`. Se copian de los `.env.example`, que ya
apuntan a la infraestructura del paso anterior:

```bash
for s in services/*/; do
  [ -f "$s.env.example" ] && cp -n "$s.env.example" "$s.env"
done
```

En PowerShell:

```powershell
Get-ChildItem services -Directory | ForEach-Object {
  $ex = Join-Path $_.FullName ".env.example"
  $dst = Join-Path $_.FullName ".env"
  if ((Test-Path $ex) -and -not (Test-Path $dst)) { Copy-Item $ex $dst }
}
```

Los secretos vienen vacíos y **ningún servicio arranca sin ellos**. Hay que
rellenar:

| Variable              | Dónde                         | Valor                                                                         |
| --------------------- | ----------------------------- | ----------------------------------------------------------------------------- |
| `JWT_SECRET`          | los 8 `.env`                  | El mismo en todos                                                             |
| `JWT_REFRESH_SECRET`  | `auth-service`                | Distinto de `JWT_SECRET`                                                      |
| `INTERNAL_API_SECRET` | `auth-service`, `api-gateway` | El mismo que traen los otros seis: `dev-internal-secret-change-in-production` |

En desarrollo vale cualquier valor; la longitud mínima (32 caracteres) y el
rechazo de los valores de ejemplo solo se aplican con `NODE_ENV=production`.

Opcionales:

- **Correo** (`notification-service`): las `SMTP_*`. Con Gmail hace falta una
  contraseña de aplicación.
- **Imágenes** (`core-service`): se guardan en disco (`MEDIA_DIR=./media`);
  `MEDIA_DRIVER=s3` usa las `AWS_*` en su lugar.
- **Frontend**: funciona sin `.env`; `apps/frontend/.env.example` documenta
  `GATEWAY_URL`, `NEXT_PUBLIC_SITE_URL` y `NEXT_PUBLIC_IMAGE_HOSTS`.

## 4. Compilar los paquetes compartidos

Los servicios importan `@beautyspot/*` desde su `dist/`, así que hay que
compilarlos antes del primer arranque y cada vez que se toque un paquete:

```bash
npx turbo build --filter="./packages/*"
```

`npm run build` también sirve, pero construye además el frontend de producción
(ver «Problemas frecuentes»).

## 5. Esquema de base de datos

No hay que ejecutar nada. En desarrollo TypeORM arranca con `synchronize` y crea
las tablas desde las entidades. En producción el esquema lo crean las
migraciones: si cambias una entidad, escribe también su migración (ver
[../DEPLOY.md](../DEPLOY.md)).

## 6. Datos de desarrollo

Una base recién creada está vacía. `npm run seed` crea dos negocios (una
barbería y un spa, el segundo tenant con el que se prueba el aislamiento), seis
cuentas y unos dos meses de actividad con una semana de agenda por delante.

```bash
npm run seed               # siembra, o resiembra sobre lo ya sembrado
npm run seed -- --limpiar  # borra lo sembrado y lo vuelve a sembrar
npm run seed -- --ayuda    # el resto de opciones
```

Escribe directamente en las bases, así que basta con Postgres levantado. Se
niega a correr con `NODE_ENV=production` o contra una base que no sea local.

| Cuenta                     | Rol            | Negocio           |
| -------------------------- | -------------- | ----------------- |
| `owner@beautyspot.local`   | `OWNER`        | Barbería La Noche |
| `admin@beautyspot.local`   | `ADMIN`        | Barbería La Noche |
| `pro@beautyspot.local`     | `PROFESSIONAL` | Barbería La Noche |
| `recep@beautyspot.local`   | `RECEPTIONIST` | Barbería La Noche |
| `cliente@beautyspot.local` | `CLIENT`       | —                 |
| `ownerb@beautyspot.local`  | `OWNER`        | Spa Aurora        |

Contraseña común: `Prueba2026!`. Detalle en
[`tools/seed/README.md`](../tools/seed/README.md).

## 7. Arrancar

```bash
npm run dev                        # los 8 servicios y el frontend
cd apps/frontend && npm run dev    # solo el frontend
cd services/<servicio> && npm run dev   # un servicio
```

| Aplicación  | Dirección                                                   |
| ----------- | ----------------------------------------------------------- |
| Frontend    | <http://localhost:8080>                                     |
| API Gateway | <http://localhost:3000>                                     |
| Servicios   | 3001 a 3007 (ver [../README.md](../README.md#arquitectura)) |

`curl http://localhost:3000/health` responde `healthy` si el gateway llega a
todos los servicios y `degraded` (503) si falta alguno.

**En Windows, mejor no usar `npm run dev` en la raíz.** El watcher de Nest
reinicia cada servicio con `taskkill /pid <n> /T /F`, que a veces falla: el
servicio muere sin volver a levantarse y arrastra al `turbo dev` entero. Lo
práctico es arrancar el frontend por su lado y cada servicio que se esté tocando
en su propia terminal.

## Comandos habituales

Lint, tipos, formato y tests están en el [README](../README.md#scripts); cómo
ejecutar los tests de un solo servicio y los de integración, en
[TESTING.md](TESTING.md).

## Problemas frecuentes

**`npm install` falla con conflictos de peer dependencies**
Falta `--legacy-peer-deps`.

**Un servicio no arranca: `no puede arrancar: la configuración tiene N problema(s)`**
Falta su `.env` o un secreto está vacío. El mensaje lista qué variable falla;
ver el paso 3.

**`TS2307: Cannot find module '@beautyspot/...'`**
Los paquetes compartidos no están compilados (paso 4).

**El frontend responde 404 en todo menos `/`**
`next dev` está reutilizando el `.next` de un `npm run build`. Parar el
frontend, borrar `apps/frontend/.next` y volver a arrancarlo.

**`ECONNREFUSED` en el puerto 5433**
Postgres no está arriba (`npm run docker:up`) o el `.env` apunta a 5432.

**Timeouts de 5 s o `ECONNRESET` contra Postgres, Redis o RabbitMQ (Windows)**
`localhost` resuelve a `::1`, donde puede escuchar el reenviador de WSL sin
entregar a los contenedores. Cambiar `localhost` por `127.0.0.1` en los `.env`
locales (no en los `.env.example`).

**`port is already allocated` al levantar el compose**
Otro proceso usa 5433, 6379 o 5672. Ver [DOCKER.md](DOCKER.md#problemas-frecuentes).

**Las bases de datos no existen**
`init.sh` solo corre en el primer arranque del volumen. Recrearlo como se
explica en [DOCKER.md](DOCKER.md#infraestructura-de-desarrollo).

**`npm run format` cambia cientos de ficheros en Windows**
Prettier normaliza CRLF a LF. No commitear ese ruido: formatear solo los
ficheros tocados.

# Docker en BeautySpot

Qué levanta cada compose, cómo se construyen las imágenes y comandos útiles.

## Los tres ficheros de Compose

| Fichero                   | Qué levanta                                                | Para qué                                  |
| ------------------------- | ---------------------------------------------------------- | ----------------------------------------- |
| `docker-compose.yml`      | Postgres, Redis y RabbitMQ                                 | Desarrollo (`npm run docker:up`)          |
| `docker-compose.test.yml` | La misma infraestructura en otros puertos                  | Tests de integración                      |
| `docker-compose.prod.yml` | Infraestructura + 8 servicios + frontend (12 contenedores) | Producción ([../DEPLOY.md](../DEPLOY.md)) |

Los tres usan las mismas versiones: `postgres:16.16-alpine`,
`redis:7.4.12-alpine` y `rabbitmq:4.4.2-management-alpine` (también fijadas en
`.github/workflows/tests.yml`). Subir una es cambiarla en los cuatro sitios.

En desarrollo y test los microservicios no van en contenedores: corren en el
host con `npm run dev`. Todos los puertos se publican solo en `127.0.0.1`.

### Puertos y credenciales

Desarrollo y test usan puertos distintos para poder tener ambos a la vez:

| Contenedor | Desarrollo                                    | Test                                         |
| ---------- | --------------------------------------------- | -------------------------------------------- |
| PostgreSQL | 5433 · `postgres` / `postgres`                | 5434 · `postgres` / `postgres_test`          |
| Redis      | 6379 · clave `redis123`                       | 6380 · clave `redis_test`                    |
| RabbitMQ   | 5672 / 15672 · `beautyspot` / `beautyspot123` | 5673 / 15673 · `beautyspot_test` / `test123` |

## Infraestructura de desarrollo

```bash
npm run docker:up        # docker-compose up -d
npm run docker:down      # docker-compose down
npm run docker:logs      # docker-compose logs -f
npm run docker:restart   # docker-compose restart
```

En el primer arranque del volumen de Postgres, `infra/docker/postgres/init.sh`
crea las 7 bases (`beautyspot_auth`, `beautyspot_core`, …), cada una con un
usuario del mismo nombre que es su único dueño. Con el volumen ya creado el
script no vuelve a correr; para empezar de cero hay que borrarlo:

```bash
npm run docker:down
docker volume rm beautyspot_postgres_data   # el prefijo es el nombre de la carpeta
npm run docker:up
```

Para borrar también Redis y RabbitMQ: `docker compose down -v`.

## Infraestructura de test

```bash
docker compose -f docker-compose.test.yml up -d --wait
npm run test:int --workspace @beautyspot/payment-service
docker compose -f docker-compose.test.yml down -v
```

`--wait` espera a que los tres healthchecks estén en _healthy_. Las bases de test
las crea `infra/docker/postgres/init-test.sql`. Ver [TESTING.md](TESTING.md).

## Imágenes de la aplicación

Hay 9 Dockerfile, uno por microservicio y uno para el frontend, todos
multi-stage sobre `node:26.12.1-alpine`. **El contexto de build es siempre la
raíz del monorepo**:

```bash
docker build -f services/auth-service/Dockerfile -t beautyspot-auth-service .
docker build -f apps/frontend/Dockerfile -t beautyspot-frontend .
```

Cada Dockerfile copia el repositorio entero (`COPY . .`), instala y compila con
`npx turbo run build --filter=@beautyspot/<paquete>`, que arrastra los paquetes
`@beautyspot/*` de los que depende. Con el contexto en la carpeta del servicio
esos paquetes no existen y el build falla. La imagen final corre como `node` y
trae un `HEALTHCHECK` contra `/health`.

Como se copia todo el repositorio, cualquier fichero que entre en el contexto
invalida la caché de todas las imágenes. `.dockerignore` deja fuera
`node_modules`, `dist`, `.next`, `coverage`, `.git`, `.github`, logs y los
`.env` (salvo los `.env.example`).

En producción las imágenes normalmente no se construyen a mano: la CI las
publica en GHCR al etiquetar una versión (ver [CI-CD.md](CI-CD.md) y
[../DEPLOY.md](../DEPLOY.md)).

## Comandos útiles

```bash
docker exec -it beautyspot-postgres psql -U postgres -d beautyspot_core
docker exec beautyspot-postgres psql -U postgres -c "\l"   # bases creadas
docker exec -it beautyspot-redis redis-cli -a redis123
docker exec beautyspot-rabbitmq rabbitmqctl list_queues
docker compose ps                                          # salud
```

Dentro de `psql`: `\dt` lista tablas, `\d users` describe una, `\q` sale.

## Problemas frecuentes

**`port is already allocated`**
Otro proceso ocupa 5433, 6379 o 5672:

```bash
netstat -ano | findstr :5433     # Windows
lsof -i :5433                    # Linux/macOS
```

**Las bases de datos no existen aunque el contenedor está arriba**
`init.sh` solo corre en el primer arranque del volumen. Recrear el volumen
(arriba).

**Docker Desktop no arranca (Windows)**
Comprobar que WSL 2 está instalado y la virtualización habilitada en la BIOS.

**El build del frontend falla con `Cannot find module '@beautyspot/...'`**
Falta declarar esa dependencia en `apps/frontend/package.json`. Turbo deriva el
grafo de build de los `package.json`, así que una dependencia usada pero no
declarada queda fuera del `--filter` y su `dist` no se construye.

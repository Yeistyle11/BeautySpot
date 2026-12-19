# Estrategia de tests

Dos niveles con propósitos distintos: **unitarios** contra dependencias
simuladas e **integración** contra PostgreSQL, Redis y RabbitMQ reales.

|                   | Unitarios                         | Integración                                   |
| ----------------- | --------------------------------- | --------------------------------------------- |
| Patrón de fichero | `*.spec.ts`, `*.test.ts(x)`       | `*.int-test.ts`                               |
| Config            | `jest.config.js` de cada proyecto | `jest.integration.config.js` de cada servicio |
| Dependencias      | Simuladas (BD, Redis, RabbitMQ)   | Reales, vía `docker-compose.test.yml`         |
| Comando           | `npm test` (raíz)                 | `npm run test:int` (por servicio)             |
| En CI             | Job `test`                        | Job `integration`                             |

No hay tests end-to-end (navegador → gateway → servicios → base de datos) ni de
carga.

Todo lo que se type-chequea contra `@beautyspot/*` necesita los paquetes
compilados: los tipos se resuelven por `node_modules → dist/index.d.ts`. En un
clon nuevo, o tras tocar un paquete compartido, `npm run build` antes de
`npm test` o `npm run test:int`; si no, fallan con `TS2307`.

---

## Tests unitarios

```bash
npm test                 # todos los proyectos de jest.config.js
npm run test:watch
npm run test:coverage    # con cobertura y umbral
```

El `jest.config.js` de la raíz agrupa 14 proyectos: el frontend, cuatro paquetes
(`shared-utils`, `shared-constants`, `database`, `nest-common`), los ocho
servicios y `tools/dlq`. `shared-types` y `event-types` no tienen tests: son
declaraciones de tipos y constantes, y un cambio en ellos lo detectan
`npm run type-check` y los tests de quien los importa.

### Uno solo

Solo el frontend (`frontend`) y `tools/dlq` (`dlq`) declaran `displayName`, así
que desde la raíz funciona `npx jest --selectProjects frontend`. Para un servicio
o un paquete hay que entrar en su carpeta:

```bash
cd services/booking-service
npx jest appointments.service       # por nombre de fichero
npx jest -t "nombre del test"       # por nombre de test
```

### Convenciones

- Cada servicio tiene su `jest.config.js` con `preset: "ts-jest"` y un
  `moduleNameMapper` que resuelve `@beautyspot/*` a `packages/*/src`.
- `src/test/setup.ts` de cada servicio aplica los mocks comunes (BD, Redis,
  RabbitMQ) vía `setupFilesAfterEnv`.
- `no-explicit-any` está desactivada en los ficheros de test.

### Cobertura

`coverageThreshold` en el `jest.config.js` de la raíz fija los mínimos globales
(statements 92, lines 93, functions 80, branches 80); `npm run test:coverage` y
el job `test` fallan si se baja de ellos. Están justo por debajo de la medición,
así que un fichero nuevo sin cubrir puede romper el CI.

Qué cuenta lo decide el `collectCoverageFrom` de cada proyecto: en el frontend
solo `src/lib/**`; en los servicios todo `src` salvo DTOs, entidades,
interfaces, migraciones, `data-source.ts`, `main.ts` y `common/**`.

Antes de escribir un test para una rama sin cubrir, comprueba que sea alcanzable:
un `try/catch` que envuelve código que no puede lanzar se borra, no se prueba.

### Un test que vigila una regla

`packages/database/src/entities/aislamiento-de-tenant.spec.ts` lee el código de
los servicios: recorre cada consulta sobre una tabla con `businessId` y exige que
filtre por negocio o que figure en `SIN_NEGOCIO_A_PROPOSITO` con su motivo. El
aislamiento entre negocios es lógico (ADR-002) y TypeORM no tiene filtros
globales, así que sin esto una consulta que olvide el filtro devolvería datos de
otro negocio sin que nada fallara. Si el test se queja de una consulta nueva, lo
normal es filtrar por negocio; solo si de verdad cruza negocios (clave primaria
con comprobación posterior, columna única de la plataforma, ruta interna) se
añade a la lista explicando por qué.

### Esperas en el frontend

`findByText` y similares esperan 1 s por defecto. Con `npm run test:coverage`
corriendo todos los proyectos instrumentados a la vez, una aserción que dependa
de una petición puede no llegar a tiempo: pasa sola y falla en la pasada
completa. Dale margen explícito:

```ts
await screen.findByText(/…/, undefined, { timeout: 5000 });
```

---

## Tests de integración

Comprueban lo que solo existe en la base de datos o en el broker: restricciones,
índices, transacciones, concurrencia y el recorrido real de los eventos. Los
repositorios simulados devuelven lo que se les pasó, así que nada de eso se ve en
un unitario.

### Ejecutar

Usan un compose propio, separado del de desarrollo: Postgres 16 en **5434**,
Redis 7.4 en **6380** y RabbitMQ 4.4.2 en **5673** (consola en 15673). Los
`.env.test` de cada servicio ya apuntan ahí.

```bash
docker compose -f docker-compose.test.yml up -d --wait
npm run test:int --workspace @beautyspot/payment-service
docker compose -f docker-compose.test.yml down -v
```

Los ocho servicios seguidos, como hace el CI:

```bash
for s in api-gateway auth-service core-service booking-service \
         payment-service notification-service marketplace-service analytics-service; do
  npm run test:int --workspace "@beautyspot/$s"
done
```

### Qué hay

Están en `src/test/` de cada servicio. Por tipo:

| Tipo                     | Ficheros                                                                                                                                   | Qué demuestran                                                                                                                                                  |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conexión                 | `db-connection`, `redis-connection` (gateway)                                                                                              | Que el harness llega a la infraestructura                                                                                                                       |
| Esquema                  | `schema-migrations` (los siete con base)                                                                                                   | Que las migraciones sobre una base en blanco dejan el esquema de las entidades sin sentencias pendientes; sin esto `synchronize` taparía una migración olvidada |
| Aislamiento              | `aislamiento-http` (core, booking, payment, marketplace)                                                                                   | Por HTTP, el dueño de un negocio no alcanza ningún recurso de otro                                                                                              |
| Invariantes en la base   | p. ej. `cash-session-single-open`, `cobro-repetido`, `numeracion-facturas`, `preferencias-unicas`, `catalogos-acotados`                    | Los índices únicos parciales y los `CHECK` rechazan lo que deben                                                                                                |
| Concurrencia             | p. ej. `doble-reserva-concurrente`, `transiciones-concurrentes`, `devoluciones-concurrentes`, `resenas-concurrentes`, `edicion-simultanea` | Dos peticiones simultáneas no rompen la regla                                                                                                                   |
| Outbox y bus             | `outbox-atomicidad`, `reintento-del-outbox`, `evento-sin-cola`, `idempotencia-eventos`, `recorrido-del-bus`                                | El evento se confirma con el cambio, se reintenta, no se duplica, y llega del outbox al consumidor por la cola real                                             |
| Rate limiting            | `rate-limit` (gateway)                                                                                                                     | El limitador contra Redis real                                                                                                                                  |
| Reglas con fecha o datos | p. ej. `cruce-de-medianoche`, `cumpleanos`, `purga-de-caducados`, `busqueda-sin-tildes`                                                    | Comportamiento que depende de SQL real                                                                                                                          |

### Cómo escribir uno

```ts
import { DataSource } from "typeorm";

describe("Integración: ...", () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    dataSource = new DataSource({
      type: "postgres",
      url: process.env.DATABASE_URL, // lo carga integration-setup.ts desde .env.test
      entities: [
        /* las entidades del servicio */
      ],
      synchronize: true,
    });
    await dataSource.initialize();
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  // La base es compartida entre ficheros del mismo servicio: limpiar siempre.
  beforeEach(async () => {
    await dataSource.query('TRUNCATE TABLE "mi_tabla" CASCADE');
  });
});
```

Reglas:

1. **`TRUNCATE` en `beforeEach`**: todos los ficheros de un servicio comparten una
   base.
2. **Nombre `*.int-test.ts`**: el `testRegex` de los unitarios es `.spec.ts$`, así
   que no se cuela en `npm test` ni en la cobertura.
3. **Clientes que fallen rápido**: uno que reintenta para siempre deja Jest vivo.
   Con `ioredis`, `lazyConnect`, `retryStrategy: () => null` y
   `enableOfflineQueue: false`.
4. **Paquetes compilados** (ver arriba).

### El harness

`jest.integration.config.js` hereda del `jest.config.js` del servicio y cambia:

| Opción               | Valor                           | Por qué                                                                                                        |
| -------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `testRegex`          | `.*\.int-test\.ts$`             | Solo los de integración                                                                                        |
| `setupFiles`         | `src/test/integration-setup.ts` | Carga `.env.test` sin pisar lo que ya trae el entorno                                                          |
| `setupFilesAfterEnv` | `[]`                            | Anula el `setup.ts` que simula la infraestructura                                                              |
| `testTimeout`        | 30000                           | Las conexiones reales tardan más                                                                               |
| `forceExit`          | `true`                          | Red de seguridad contra handles abiertos; si sale _"Force exiting Jest"_, investigar con `--detectOpenHandles` |
| `maxWorkers`         | **1**                           | En paralelo, dos `synchronize` chocan creando el esquema y el `TRUNCATE` de uno borra las tablas del otro      |
| `bail`               | **1**                           | Para al primer fichero que falle                                                                               |

En el CI, el bucle de los ocho servicios corre con `set -euo pipefail`, así que
también se detiene en el primer servicio que falle.

---

## Qué no está cubierto

- **Tests end-to-end** y de carga: no existen.
- **Contratos del bus en general.** Productor y consumidor comparten tipos y
  routing keys de `@beautyspot/event-types`, pero solo `recorrido-del-bus`
  (analytics) ejercita el camino completo outbox → RabbitMQ → consumidor; para
  el resto, que el payload que se emite sea el que el consumidor lee no lo
  comprueba nada en ejecución.
- **El frontend fuera de `src/lib/`**: páginas y componentes tienen tests, pero
  no cuentan para la cobertura.

---

## Ver también

- [CI-CD.md](CI-CD.md) — cómo se ejecuta en GitHub Actions
- [SETUP.md](SETUP.md) — entorno de desarrollo

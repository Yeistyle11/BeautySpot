import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  createMigrationDataSourceOptions,
  patronDeMigraciones,
  createTypeOrmConfig,
  createTypeOrmModuleOptions,
  getPoolConfig,
} from "./typeorm.config";

describe("TypeOrm Config", () => {
  const mockEntities = [class MockEntity1 {}, class MockEntity2 {}];

  describe("getPoolConfig", () => {
    it("debería retornar config de producción para read en producción", () => {
      const config = getPoolConfig("read", true);

      expect(config).toEqual({
        max: 15,
        idleTimeoutMillis: 10000,
        connectionTimeoutMillis: 2000,
      });
    });

    it("debería retornar config de producción para write en producción", () => {
      const config = getPoolConfig("write", true);

      expect(config).toEqual({
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000,
      });
    });

    it("debería retornar config de producción para default en producción", () => {
      const config = getPoolConfig("default", true);

      expect(config).toEqual({
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 3000,
      });
    });

    it("los siete servicios caben juntos en un Postgres de 100 conexiones", () => {
      // analytics es el único de lectura; los otros seis, de escritura.
      const total =
        getPoolConfig("read", true).max + 6 * getPoolConfig("write", true).max;

      expect(total).toBeLessThanOrEqual(80);
    });

    describe("DB_POOL_MAX", () => {
      const original = process.env.DB_POOL_MAX;
      afterEach(() => {
        if (original === undefined) delete process.env.DB_POOL_MAX;
        else process.env.DB_POOL_MAX = original;
      });

      it("sustituye el máximo y conserva el resto", () => {
        process.env.DB_POOL_MAX = "25";

        expect(getPoolConfig("write", true)).toEqual({
          max: 25,
          idleTimeoutMillis: 30000,
          connectionTimeoutMillis: 5000,
        });
      });

      it.each(["", "0", "-3", "diez", "2.5"])(
        "un valor que no es un entero positivo (%p) no cambia nada",
        (valor) => {
          process.env.DB_POOL_MAX = valor;

          expect(getPoolConfig("write", true).max).toBe(10);
        }
      );
    });

    it("debería retornar config de desarrollo para cualquier servicio", () => {
      const config = getPoolConfig("read", false);

      expect(config).toEqual({
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000,
      });
    });

    it("debería retornar config de desarrollo para default", () => {
      const config = getPoolConfig("default", false);

      expect(config).toEqual({
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000,
      });
    });
  });

  describe("createTypeOrmConfig", () => {
    const mockDatabaseUrl = "postgresql://user:pass@localhost:5432/db";

    it("debería crear config básica con parámetros por defecto", () => {
      const config = createTypeOrmConfig(mockDatabaseUrl, mockEntities) as any;

      expect(config).toMatchObject({
        type: "postgres",
        url: mockDatabaseUrl,
        entities: mockEntities,
        synchronize: false,
        extra: expect.any(Object),
      });
    });

    it("debería desactivar synchronize en producción", () => {
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "production";

      const config = createTypeOrmConfig(
        mockDatabaseUrl,
        mockEntities,
        "default",
        true
      ) as any;

      expect(config.synchronize).toBe(false);
      expect(config.ssl).toEqual({ rejectUnauthorized: true });

      process.env.NODE_ENV = originalEnv;
    });

    describe("TLS en producción", () => {
      const originalEnv = process.env.NODE_ENV;

      beforeEach(() => {
        process.env.NODE_ENV = "production";
      });

      afterEach(() => {
        process.env.NODE_ENV = originalEnv;
        delete process.env.DATABASE_CA_CERT;
        delete process.env.DATABASE_SSL_REJECT_UNAUTHORIZED;
      });

      it("valida el certificado del servidor por defecto", () => {
        const config = createTypeOrmConfig(mockDatabaseUrl, mockEntities) as {
          ssl: unknown;
        };

        expect(config.ssl).toEqual({ rejectUnauthorized: true });
      });

      it("usa la CA indicada cuando el certificado es propio", () => {
        process.env.DATABASE_CA_CERT = "-----BEGIN CERTIFICATE-----";

        const config = createTypeOrmConfig(mockDatabaseUrl, mockEntities) as {
          ssl: unknown;
        };

        expect(config.ssl).toEqual({
          rejectUnauthorized: true,
          ca: "-----BEGIN CERTIFICATE-----",
        });
      });

      it("solo se relaja si se pide de forma explícita", () => {
        process.env.DATABASE_SSL_REJECT_UNAUTHORIZED = "false";

        const config = createTypeOrmConfig(mockDatabaseUrl, mockEntities) as {
          ssl: unknown;
        };

        expect(config.ssl).toEqual({ rejectUnauthorized: false });
      });
    });

    it("debería activar synchronize en desarrollo con parámetro true", () => {
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "development";

      const config = createTypeOrmConfig(
        mockDatabaseUrl,
        mockEntities,
        "default",
        true
      ) as any;

      expect(config.synchronize).toBe(true);

      process.env.NODE_ENV = originalEnv;
    });

    it("debería desactivar synchronize en desarrollo con parámetro false", () => {
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "development";

      const config = createTypeOrmConfig(
        mockDatabaseUrl,
        mockEntities,
        "default",
        false
      ) as any;

      expect(config.synchronize).toBe(false);

      process.env.NODE_ENV = originalEnv;
    });

    it("debería incluir logging de queries en desarrollo", () => {
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "development";

      const config = createTypeOrmConfig(mockDatabaseUrl, mockEntities) as any;

      expect(config.logging).toContain("query");

      process.env.NODE_ENV = originalEnv;
    });

    it("debería incluir logging solo de errores en producción", () => {
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "production";

      const config = createTypeOrmConfig(mockDatabaseUrl, mockEntities) as any;

      expect(config.logging).toEqual(["error", "warn"]);
      expect(config.logging).not.toContain("query");

      process.env.NODE_ENV = originalEnv;
    });

    it("debería incluir pool config del servicio", () => {
      const config = createTypeOrmConfig(
        mockDatabaseUrl,
        mockEntities,
        "read"
      ) as any;

      expect(config.extra).toMatchObject({
        max: 10,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000,
      });
    });

    it("debería incluir application_name del servicio", () => {
      const originalServiceName = process.env.SERVICE_NAME;
      process.env.SERVICE_NAME = "test-service";

      const config = createTypeOrmConfig(
        mockDatabaseUrl,
        mockEntities,
        "read"
      ) as any;

      expect(config.extra?.application_name).toBe(
        "beautyspot-read-test-service"
      );

      if (originalServiceName) {
        process.env.SERVICE_NAME = originalServiceName;
      } else {
        delete process.env.SERVICE_NAME;
      }
    });

    it('debería usar "unknown" para application_name si SERVICE_NAME no está configurado', () => {
      const originalServiceName = process.env.SERVICE_NAME;
      delete process.env.SERVICE_NAME;

      const config = createTypeOrmConfig(
        mockDatabaseUrl,
        mockEntities,
        "read"
      ) as any;

      expect(config.extra?.application_name).toBe("beautyspot-read-unknown");

      if (originalServiceName) {
        process.env.SERVICE_NAME = originalServiceName;
      }
    });

    it("debería incluir maxQueryExecutionTime en producción", () => {
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "production";

      const config = createTypeOrmConfig(mockDatabaseUrl, mockEntities) as any;

      expect(config.maxQueryExecutionTime).toBe(1000);

      process.env.NODE_ENV = originalEnv;
    });

    it("debería no incluir maxQueryExecutionTime en desarrollo", () => {
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "development";

      const config = createTypeOrmConfig(mockDatabaseUrl, mockEntities) as any;

      expect(config.maxQueryExecutionTime).toBe(0);

      process.env.NODE_ENV = originalEnv;
    });

    it("debería incluir statement_timeout en producción", () => {
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "production";

      const config = createTypeOrmConfig(mockDatabaseUrl, mockEntities) as any;

      expect(config.extra?.statement_timeout).toBe(30000);

      process.env.NODE_ENV = originalEnv;
    });

    it("debería incluir query_timeout en producción", () => {
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "production";

      const config = createTypeOrmConfig(mockDatabaseUrl, mockEntities) as any;

      expect(config.extra?.query_timeout).toBe(60000);

      process.env.NODE_ENV = originalEnv;
    });

    it("limita en producción la espera de bloqueos y las transacciones abandonadas", () => {
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "production";

      const config = createTypeOrmConfig(mockDatabaseUrl, mockEntities) as any;

      expect(config.extra?.lock_timeout).toBe(10000);
      expect(config.extra?.idle_in_transaction_session_timeout).toBe(60000);

      process.env.NODE_ENV = originalEnv;
    });
  });

  describe("createTypeOrmModuleOptions", () => {
    const originalDatabaseUrl = process.env.DATABASE_URL;

    beforeEach(() => {
      process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    });

    afterEach(() => {
      if (originalDatabaseUrl) {
        process.env.DATABASE_URL = originalDatabaseUrl;
      } else {
        delete process.env.DATABASE_URL;
      }
    });

    // Un índice sobre una tabla grande pasa de los 30 s de la aplicación, y
    // cortarlo revertiría la migración a medias del despliegue.
    it("en producción, migrar no tiene tope de tiempo pero sí de espera de bloqueos", () => {
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "production";

      const config = createMigrationDataSourceOptions(
        mockEntities,
        "/app/src/migrations"
      ) as any;

      expect(config.extra).toMatchObject({
        statement_timeout: 0,
        query_timeout: 0,
        lock_timeout: 10000,
        idle_in_transaction_session_timeout: 0,
      });
      expect(config.extra.max).toBeGreaterThan(0);

      process.env.NODE_ENV = originalEnv;
    });

    it("debería lanzar error cuando DATABASE_URL no está configurado", () => {
      delete process.env.DATABASE_URL;

      expect(() => createTypeOrmModuleOptions(mockEntities)).toThrow(
        "DATABASE_URL no está configurado"
      );
    });

    it("debería crear opciones usando DATABASE_URL del entorno", () => {
      const config = createTypeOrmModuleOptions(mockEntities) as any;

      expect(config.url).toBe("postgresql://user:pass@localhost:5432/db");
      expect(config.entities).toEqual(mockEntities);
    });

    it("debería detectar producción desde NODE_ENV", () => {
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "production";

      const config = createTypeOrmModuleOptions(mockEntities) as any;

      expect(config.synchronize).toBe(false);
      expect(config.ssl).toEqual({ rejectUnauthorized: true });

      process.env.NODE_ENV = originalEnv;
    });

    it("debería detectar desarrollo desde NODE_ENV", () => {
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "development";

      const config = createTypeOrmModuleOptions(mockEntities) as any;

      expect(config.synchronize).toBe(true);

      process.env.NODE_ENV = originalEnv;
    });
  });

  describe("migraciones", () => {
    const mockDatabaseUrl = "postgresql://user:pass@localhost:5432/db";

    it("no debería ejecutar migraciones al arrancar la aplicación", () => {
      const config = createTypeOrmConfig(mockDatabaseUrl, mockEntities) as any;

      expect(config.migrationsRun).toBe(false);
    });

    it("debería dejar la lista de migraciones vacía por defecto", () => {
      const config = createTypeOrmConfig(mockDatabaseUrl, mockEntities) as any;

      expect(config.migrations).toEqual([]);
    });

    it("debería propagar el patrón de migraciones recibido", () => {
      const config = createTypeOrmConfig(
        mockDatabaseUrl,
        mockEntities,
        "default",
        false,
        ["src/migrations/*.ts"]
      ) as any;

      expect(config.migrations).toEqual(["src/migrations/*.ts"]);
    });
  });

  describe("createMigrationDataSourceOptions", () => {
    const originalDatabaseUrl = process.env.DATABASE_URL;

    beforeEach(() => {
      process.env.DATABASE_URL = "postgresql://user:pass@localhost:5432/db";
    });

    afterEach(() => {
      if (originalDatabaseUrl) {
        process.env.DATABASE_URL = originalDatabaseUrl;
      } else {
        delete process.env.DATABASE_URL;
      }
    });

    it("debería buscar las migraciones bajo el directorio indicado", () => {
      const config = createMigrationDataSourceOptions(
        mockEntities,
        "/app/src/migrations"
      ) as any;

      expect(config.migrations).toEqual(["/app/src/migrations/*.ts"]);
    });

    describe("patronDeMigraciones", () => {
      let dir: string;
      beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), "migraciones-"));
      });
      afterEach(() => rmSync(dir, { recursive: true, force: true }));

      it("en src/ toma las fuentes", () => {
        writeFileSync(join(dir, "1-Inicial.ts"), "");

        expect(patronDeMigraciones(dir)).toBe(`${dir}/*.ts`);
      });

      // Junto a cada .js el build deja un .d.ts, que node no puede cargar.
      it("en dist/ toma solo las compiladas, no las declaraciones", () => {
        writeFileSync(join(dir, "1-Inicial.js"), "");
        writeFileSync(join(dir, "1-Inicial.d.ts"), "");

        expect(patronDeMigraciones(dir)).toBe(`${dir}/*.js`);
      });

      it("sin directorio busca fuentes, que no encontrará", () => {
        expect(patronDeMigraciones(join(dir, "no-existe"))).toBe(
          `${join(dir, "no-existe")}/*.ts`
        );
      });
    });

    // Sincronizar por reflexión mientras se migra crearía el esquema por su
    // cuenta y haría inútil la migración que se está ejecutando.
    it("debería mantener synchronize desactivado incluso fuera de producción", () => {
      const originalEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "development";

      const config = createMigrationDataSourceOptions(
        mockEntities,
        "/app/src/migrations"
      ) as any;

      expect(config.synchronize).toBe(false);

      process.env.NODE_ENV = originalEnv;
    });

    it("debería lanzar error cuando DATABASE_URL no está configurado", () => {
      delete process.env.DATABASE_URL;

      expect(() =>
        createMigrationDataSourceOptions(mockEntities, "/app/src/migrations")
      ).toThrow("DATABASE_URL no está configurado");
    });
  });

  describe("service types", () => {
    it("debería soportar tipo read", () => {
      const config = createTypeOrmConfig("postgres://url", [], "read");

      expect(config.extra?.application_name).toContain("read");
    });

    it("debería soportar tipo write", () => {
      const config = createTypeOrmConfig("postgres://url", [], "write");

      expect(config.extra?.application_name).toContain("write");
    });

    it("debería soportar tipo default", () => {
      const config = createTypeOrmConfig("postgres://url", [], "default");

      expect(config.extra?.application_name).toContain("default");
    });
  });
});

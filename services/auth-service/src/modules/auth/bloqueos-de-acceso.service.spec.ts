import {
  BLOQUEO_BASE_MINUTOS,
  BLOQUEO_MAXIMO_MINUTOS,
  MAX_INTENTOS_FALLIDOS,
  MAX_INTENTOS_FALLIDOS_CUENTA,
} from "@beautyspot/shared-constants";
import { EventNames } from "@beautyspot/event-types";
import {
  BloqueosDeAccesoService,
  minutosDeBloqueo,
} from "./bloqueos-de-acceso.service";

const IP = "203.0.113.7";
const HASTA = new Date("2026-12-16T15:00:00.000Z");

const usuario = (cambios: Record<string, unknown> = {}) =>
  ({
    id: "user-1",
    email: "dueno@example.com",
    name: "Dueño",
    lockedUntil: null,
    failedLoginAttempts: 0,
    lockoutCount: 0,
    ...cambios,
  }) as never;

/**
 * Respuestas de la base por sentencia. Cada clave es un trozo del SQL; la
 * prueba dice qué filas devuelve cada una.
 */
type Respuestas = Partial<
  Record<
    | "leerIp"
    | "sumarIp"
    | "bloquearIp"
    | "sumarCuenta"
    | "bloquearCuenta"
    | "aviso",
    unknown[]
  >
>;

function crear(respuestas: Respuestas = {}) {
  const consulta = jest.fn(async (sql: string) => {
    if (sql.includes('SELECT "bloqueado_hasta"'))
      return respuestas.leerIp ?? [];
    if (sql.includes('INSERT INTO "bloqueos_de_acceso"')) {
      return respuestas.sumarIp ?? [{ fallos: 1, bloqueos: 0 }];
    }
    if (sql.includes('UPDATE "bloqueos_de_acceso"')) {
      return respuestas.bloquearIp ?? [{ hasta: HASTA }];
    }
    if (sql.includes('"failed_login_attempts" + 1')) {
      return respuestas.sumarCuenta ?? [{ fallos: 1, bloqueos: 0 }];
    }
    if (sql.includes('"locked_until" = now()')) {
      return respuestas.bloquearCuenta ?? [{ hasta: HASTA }];
    }
    if (sql.includes("ultimo_aviso_de_bloqueo")) {
      return respuestas.aviso ?? [{ id: "user-1" }];
    }
    return [];
  });
  const repoUsuarios = { update: jest.fn() };
  const manager = {
    query: consulta,
    getRepository: jest.fn(() => repoUsuarios),
  };
  const dataSource = {
    query: consulta,
    getRepository: jest.fn(() => repoUsuarios),
    transaction: jest.fn((cb: (m: unknown) => unknown) => cb(manager)),
  };
  const outbox = { enqueue: jest.fn() };
  const servicio = new BloqueosDeAccesoService(
    dataSource as never,
    outbox as never
  );
  const sentencias = () => consulta.mock.calls.map(([sql]) => sql as string);
  return { servicio, consulta, outbox, repoUsuarios, manager, sentencias };
}

describe("minutosDeBloqueo", () => {
  it("empieza en la espera base y la dobla en cada bloqueo encadenado", () => {
    expect(minutosDeBloqueo(1)).toBe(BLOQUEO_BASE_MINUTOS);
    expect(minutosDeBloqueo(2)).toBe(BLOQUEO_BASE_MINUTOS * 2);
  });

  it("no pasa del tope", () => {
    expect(minutosDeBloqueo(99)).toBe(BLOQUEO_MAXIMO_MINUTOS);
  });
});

describe("BloqueosDeAccesoService", () => {
  describe("bloqueoVigente", () => {
    it("el bloqueo de la cuenta entera vale para todas las IP", async () => {
      const { servicio, consulta } = crear();
      const hasta = new Date(Date.now() + 60000);

      await expect(
        servicio.bloqueoVigente(usuario({ lockedUntil: hasta }), IP)
      ).resolves.toBe(hasta);
      expect(consulta).not.toHaveBeenCalled();
    });

    it("mira el bloqueo de esa IP, y solo el de esa", async () => {
      const { servicio, consulta } = crear({
        leerIp: [{ bloqueado_hasta: HASTA.toISOString() }],
      });

      await expect(servicio.bloqueoVigente(usuario(), IP)).resolves.toEqual(
        HASTA
      );
      expect(consulta).toHaveBeenCalledWith(expect.any(String), ["user-1", IP]);
    });

    it("sin bloqueo en esa IP, puede entrar", async () => {
      const { servicio } = crear({ leerIp: [] });

      await expect(servicio.bloqueoVigente(usuario(), IP)).resolves.toBeNull();
    });
  });

  describe("anotarFallo", () => {
    it("por debajo de los dos máximos solo suma", async () => {
      const { servicio, sentencias, outbox } = crear();

      await expect(servicio.anotarFallo(usuario(), IP)).resolves.toEqual([]);

      expect(sentencias()).toHaveLength(2);
      expect(outbox.enqueue).not.toHaveBeenCalled();
    });

    // Lo que corrige el hallazgo: quien falla bloquea su IP, no la cuenta.
    it("al llegar al máximo desde una IP bloquea esa IP y no la cuenta", async () => {
      const { servicio, consulta } = crear({
        sumarIp: [{ fallos: MAX_INTENTOS_FALLIDOS, bloqueos: 0 }],
      });

      await expect(servicio.anotarFallo(usuario(), IP)).resolves.toEqual([
        "ip",
      ]);

      expect(consulta).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE "bloqueos_de_acceso"'),
        ["user-1", IP, 1, BLOQUEO_BASE_MINUTOS, MAX_INTENTOS_FALLIDOS]
      );
      expect(consulta).not.toHaveBeenCalledWith(
        expect.stringContaining('"locked_until" = now()'),
        expect.anything()
      );
    });

    it("encadena la espera de los bloqueos de una IP", async () => {
      const { servicio, consulta } = crear({
        sumarIp: [{ fallos: MAX_INTENTOS_FALLIDOS, bloqueos: 2 }],
      });

      await servicio.anotarFallo(usuario(), IP);

      expect(consulta).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE "bloqueos_de_acceso"'),
        ["user-1", IP, 3, BLOQUEO_BASE_MINUTOS * 4, MAX_INTENTOS_FALLIDOS]
      );
    });

    // De muchos intentos a la vez que llegan al máximo, el UPDATE condicionado
    // solo bloquea uno: los demás no escriben ni avisan.
    it("si otro intento ya bloqueó, no avisa otra vez", async () => {
      const { servicio, outbox } = crear({
        sumarIp: [{ fallos: MAX_INTENTOS_FALLIDOS, bloqueos: 0 }],
        bloquearIp: [],
      });

      await expect(servicio.anotarFallo(usuario(), IP)).resolves.toEqual([]);
      expect(outbox.enqueue).not.toHaveBeenCalled();
    });

    it("un ataque repartido entre muchas IP acaba bloqueando la cuenta", async () => {
      const { servicio, consulta } = crear({
        sumarCuenta: [{ fallos: MAX_INTENTOS_FALLIDOS_CUENTA, bloqueos: 0 }],
      });

      await expect(servicio.anotarFallo(usuario(), IP)).resolves.toEqual([
        "cuenta",
      ]);
      expect(consulta).toHaveBeenCalledWith(
        expect.stringContaining('"locked_until" = now()'),
        ["user-1", 1, BLOQUEO_BASE_MINUTOS, MAX_INTENTOS_FALLIDOS_CUENTA]
      );
    });

    it("avisa al titular del bloqueo, con hasta cuándo y por qué", async () => {
      const { servicio, outbox, manager } = crear({
        sumarIp: [{ fallos: MAX_INTENTOS_FALLIDOS, bloqueos: 0 }],
      });

      await servicio.anotarFallo(usuario(), IP);

      expect(outbox.enqueue).toHaveBeenCalledWith(manager, {
        eventType: EventNames.AUTH_CUENTA_BLOQUEADA,
        aggregateType: "users",
        aggregateId: "user-1",
        payload: {
          userId: "user-1",
          email: "dueno@example.com",
          name: "Dueño",
          hasta: HASTA.toISOString(),
          motivo: "ip",
        },
      });
    });

    // Quien insiste desde muchas IP no le llena el buzón al titular.
    it("no avisa si ya se avisó hace poco", async () => {
      const { servicio, outbox } = crear({
        sumarIp: [{ fallos: MAX_INTENTOS_FALLIDOS, bloqueos: 0 }],
        aviso: [],
      });

      await expect(servicio.anotarFallo(usuario(), IP)).resolves.toEqual([
        "ip",
      ]);
      expect(outbox.enqueue).not.toHaveBeenCalled();
    });
  });

  describe("limpiarTrasAcceso", () => {
    it("olvida los fallos de esa IP y deja la cuenta como estaba si no tenía", async () => {
      const { servicio, consulta, repoUsuarios } = crear();

      await servicio.limpiarTrasAcceso(usuario(), IP);

      expect(consulta).toHaveBeenCalledWith(
        expect.stringContaining('DELETE FROM "bloqueos_de_acceso"'),
        ["user-1", IP]
      );
      expect(repoUsuarios.update).not.toHaveBeenCalled();
    });

    it("pone a cero los fallos de la cuenta si los había", async () => {
      const { servicio, repoUsuarios } = crear();

      await servicio.limpiarTrasAcceso(usuario({ failedLoginAttempts: 7 }), IP);

      expect(repoUsuarios.update).toHaveBeenCalledWith("user-1", {
        failedLoginAttempts: 0,
        lockoutCount: 0,
        lockedUntil: null,
      });
    });
  });

  it("levantarTodos borra los bloqueos de cualquier IP y el de la cuenta", async () => {
    const { servicio, consulta, repoUsuarios, manager } = crear();

    await servicio.levantarTodos(manager as never, "user-1");

    expect(consulta).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM "bloqueos_de_acceso"'),
      ["user-1"]
    );
    expect(repoUsuarios.update).toHaveBeenCalledWith("user-1", {
      failedLoginAttempts: 0,
      lockoutCount: 0,
      lockedUntil: null,
    });
  });
});

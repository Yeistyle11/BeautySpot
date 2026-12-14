import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { randomUUID } from "crypto";
import { DataSource } from "typeorm";
import Redis from "ioredis";
import { insertarFila } from "@beautyspot/database";
import {
  RutaConParametros as Ruta,
  configurarMicroservicio,
  pedirComo,
  rutasConParametros,
  tokenDePrueba,
} from "@beautyspot/nest-common";

const NEGOCIO_A = randomUUID();
const NEGOCIO_B = randomUUID();
const DUENO_A = randomUUID();
const DUENO_B = randomUUID();
const SECRETO = "secreto-de-la-prueba-de-aislamiento-0123456789";

/**
 * Aislamiento entre negocios por HTTP en booking, con la aplicación real: el
 * dueño del negocio B pide cada cita, bloqueo y agenda del negocio A por su
 * id y tiene que recibir 404 (o 403). Las rutas salen de los controladores.
 *
 * Las rutas `mine/` son del cliente que reservó, no del negocio: las barre la
 * matriz (un dueño recibe 403), pero el control de lectura no las cuenta.
 */
describe("Integración: un negocio no alcanza las citas de otro (HTTP)", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let redis: Redis;
  let base: string;
  const delNegocioA: Record<string, string> = {};

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRETO;
    process.env.OUTBOX_RELAY_ENABLED = "false";

    const { AppModule } = await import("../app.module");
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configurarMicroservicio(app);
    await app.init();
    await app.listen(0, "127.0.0.1");
    base = await app.getUrl();
    dataSource = app.get(DataSource);

    redis = new Redis({
      host: process.env.REDIS_HOST,
      port: Number(process.env.REDIS_PORT),
      password: process.env.REDIS_PASSWORD,
    });
    await redis.set(`tokenVersion:${DUENO_A}`, "0");
    await redis.set(`tokenVersion:${DUENO_B}`, "0");

    const fila = async (tabla: string, valores: Record<string, unknown>) => {
      const id = randomUUID();
      const error = await insertarFila(dataSource, tabla, { id, ...valores });
      if (error) throw new Error(`${tabla}: ${JSON.stringify(error)}`);
      return id;
    };

    const enA = { business_id: NEGOCIO_A };
    delNegocioA.profesional = randomUUID();
    delNegocioA.cita = await fila("appointments", {
      ...enA,
      professional_id: delNegocioA.profesional,
      date: "2026-01-15",
      start_time: "10:00",
      end_time: "11:00",
      status: "CONFIRMED",
    });
    delNegocioA.bloqueo = await fila("blocked_slots", {
      ...enA,
      professional_id: delNegocioA.profesional,
    });
    await fila("availabilities", {
      ...enA,
      professional_id: delNegocioA.profesional,
    });
  }, 90000);

  afterAll(async () => {
    await redis?.quit();
    await app?.close();
  });

  const RECURSO_POR_CONTROLADOR: Record<string, string> = {
    "/appointments/mine": "cita",
    "/appointments": "cita",
    "/blocked-slots": "bloqueo",
    "/professionals/:professionalId/blocked-slots": "bloqueo",
  };
  const RECURSO_POR_PARAMETRO: Record<string, string> = {
    professionalId: "profesional",
  };

  /** Cuerpos válidos, para que la petición pase el pipe y llegue a la consulta. */
  const CUERPOS: Record<string, () => Record<string, unknown>> = {
    "PATCH /appointments/:id/reschedule": () => ({
      date: "2030-01-15",
      startTime: "10:00",
    }),
    "PATCH /appointments/mine/:id/reschedule": () => ({
      date: "2030-01-15",
      startTime: "10:00",
    }),
    "POST /appointments/:id/cancel": () => ({ motivo: "NEGOCIO_CANCELA" }),
    "POST /professionals/:professionalId/blocked-slots": () => ({
      date: "2030-01-15",
      startTime: "10:00",
      endTime: "11:00",
    }),
    "POST /professionals/:professionalId/availability": () => ({
      slots: [{ dayOfWeek: 1, startTime: "09:00", endTime: "18:00" }],
    }),
  };

  /**
   * Rutas por profesional que aceptan el id de un profesional ajeno: booking
   * no sabe de quién es (lo sabe core) y lee y escribe solo dentro del negocio
   * de quien llama, así que el otro negocio ve una agenda vacía y lo que
   * escribe se queda en la suya. La última prueba comprueba que la del negocio
   * A no cambia.
   */
  const SOLO_DENTRO_DEL_NEGOCIO_PROPIO = new Set([
    "GET /professionals/:professionalId/availability",
    "POST /professionals/:professionalId/availability",
    "GET /professionals/:professionalId/blocked-slots",
    "POST /professionals/:professionalId/blocked-slots",
  ]);

  const resolver = ({ ruta }: Ruta): string => {
    const controlador = Object.keys(RECURSO_POR_CONTROLADOR)
      .sort((a, b) => b.length - a.length)
      .find((c) => ruta.startsWith(`${c}/`));
    return ruta.replace(/:(\w+)/g, (_, parametro: string) => {
      const recurso =
        RECURSO_POR_PARAMETRO[parametro] ??
        (parametro === "id" && controlador
          ? RECURSO_POR_CONTROLADOR[controlador]
          : undefined);
      const id = recurso ? delNegocioA[recurso] : undefined;
      if (!id) throw new Error(`Sin recurso para :${parametro} en ${ruta}`);
      return id;
    });
  };

  const pedir = (r: Ruta, usuario: string, negocio: string) =>
    pedirComo(base, {
      metodo: r.metodo,
      url: resolver(r),
      token: tokenDePrueba(SECRETO, { usuario, negocio }),
      negocio,
      cuerpo: CUERPOS[`${r.metodo} ${r.ruta}`]?.(),
    });

  it("encuentra las rutas que barrer", () => {
    const rutas = rutasConParametros(app);
    expect(rutas.length).toBeGreaterThan(10);
    for (const r of rutas) expect(() => resolver(r)).not.toThrow();
  });

  it("el dueño del negocio A lee sus propias citas y agendas", async () => {
    const lecturas = rutasConParametros(app).filter(
      (r) => r.metodo === "GET" && !r.ruta.includes("/mine/")
    );
    expect(lecturas.length).toBeGreaterThan(0);
    const fallos: string[] = [];
    for (const r of lecturas) {
      const respuesta = await pedir(r, DUENO_A, NEGOCIO_A);
      if (respuesta.status >= 400)
        fallos.push(
          `${r.metodo} ${r.ruta} → ${respuesta.status} ${JSON.stringify(respuesta.error ?? "")}`
        );
    }
    expect(fallos).toEqual([]);
  });

  it("el dueño del negocio B no alcanza nada del negocio A", async () => {
    const filtraciones: string[] = [];
    for (const r of rutasConParametros(app)) {
      if (SOLO_DENTRO_DEL_NEGOCIO_PROPIO.has(`${r.metodo} ${r.ruta}`)) continue;
      const respuesta = await pedir(r, DUENO_B, NEGOCIO_B);
      if (![403, 404].includes(respuesta.status))
        filtraciones.push(
          `${r.metodo} ${r.ruta} → ${respuesta.status} ${JSON.stringify(respuesta.error ?? "")}`
        );
    }
    expect(filtraciones).toEqual([]);
  });

  it("lo que el negocio B escribe para el profesional ajeno queda en su negocio", async () => {
    for (const clave of SOLO_DENTRO_DEL_NEGOCIO_PROPIO) {
      const [metodo, ruta] = clave.split(" ");
      const respuesta = await pedir({ metodo, ruta }, DUENO_B, NEGOCIO_B);
      expect(respuesta.status).toBeLessThan(300);
    }
    const delA = await dataSource.query(
      `SELECT count(*)::int AS n FROM "availabilities" WHERE "business_id" = $1`,
      [NEGOCIO_A]
    );
    expect(delA[0].n).toBe(1);
  });

  it("la cita y el bloqueo del negocio A siguen como estaban", async () => {
    const [cita] = await dataSource.query(
      `SELECT "status", "date" FROM "appointments" WHERE "id" = $1`,
      [delNegocioA.cita]
    );
    const bloqueos = await dataSource.query(
      `SELECT 1 FROM "blocked_slots" WHERE "id" = $1`,
      [delNegocioA.bloqueo]
    );
    expect(cita).toMatchObject({ status: "CONFIRMED" });
    expect(bloqueos).toHaveLength(1);
  });
});

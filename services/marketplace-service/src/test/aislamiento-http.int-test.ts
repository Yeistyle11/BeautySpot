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
 * Aislamiento entre negocios por HTTP en marketplace, con la aplicación real:
 * el dueño del negocio B pide cada reseña y perfil del negocio A por su id y
 * tiene que recibir 404 (o 403). Las rutas salen de los controladores.
 */
describe("Integración: un negocio no alcanza las reseñas de otro (HTTP)", () => {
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
    delNegocioA.negocio = NEGOCIO_A;
    delNegocioA.indice = "0";
    delNegocioA.profesional = randomUUID();
    delNegocioA.cita = randomUUID();
    await fila("business_profiles", { ...enA });
    await fila("professional_profiles", {
      ...enA,
      professional_id: delNegocioA.profesional,
    });
    delNegocioA.resena = await fila("reviews", {
      ...enA,
      appointment_id: delNegocioA.cita,
      professional_id: delNegocioA.profesional,
      status: "PUBLICADA",
      rating: 5,
      comment: "Muy bien",
    });
  }, 90000);

  afterAll(async () => {
    await redis?.quit();
    await app?.close();
  });

  const RECURSO_POR_CONTROLADOR: Record<string, string> = {
    "/reviews": "resena",
  };
  const RECURSO_POR_PARAMETRO: Record<string, string> = {
    businessId: "negocio",
    professionalId: "profesional",
    appointmentId: "cita",
    index: "indice",
  };

  /** Cuerpos válidos, para que la petición pase el pipe y llegue a la consulta. */
  const CUERPOS: Record<string, () => Record<string, unknown>> = {
    "PUT /professional-profiles/:professionalId/visibility": () => ({
      visibleOnProfile: false,
    }),
    "POST /reviews/:id/respond": () => ({ response: "Gracias" }),
    "PATCH /reviews/:id/respond": () => ({ response: "Gracias" }),
    "POST /reviews/:id/report": () => ({ reason: "SPAM" }),
    "PATCH /reviews/:id/moderar": () => ({ status: "OCULTA" }),
  };

  /**
   * Una reseña publicada es pública: cualquier usuario puede marcarla como
   * útil o denunciarla, sea del negocio que sea (`@SkipBusinessScope`).
   */
  const ABIERTAS_A_CUALQUIER_USUARIO = new Set([
    "POST /reviews/:id/helpful",
    "DELETE /reviews/:id/helpful",
    "POST /reviews/:id/report",
  ]);

  /** Del cliente que escribió la reseña (`@Roles(CLIENT)`): un dueño no las usa. */
  const DEL_CLIENTE = new Set([
    "GET /reviews/appointment/:appointmentId",
    "PATCH /reviews/:id",
    "DELETE /reviews/:id",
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

  it("el dueño del negocio B no alcanza nada del negocio A", async () => {
    const filtraciones: string[] = [];
    for (const r of rutasConParametros(app)) {
      if (ABIERTAS_A_CUALQUIER_USUARIO.has(`${r.metodo} ${r.ruta}`)) continue;
      const respuesta = await pedir(r, DUENO_B, NEGOCIO_B);
      if (![403, 404].includes(respuesta.status))
        filtraciones.push(
          `${r.metodo} ${r.ruta} → ${respuesta.status} ${JSON.stringify(respuesta.error ?? "")}`
        );
    }
    expect(filtraciones).toEqual([]);
  });

  it("la reseña del negocio A sigue como estaba", async () => {
    const [resena] = await dataSource.query(
      `SELECT "status", "comment", "response" FROM "reviews" WHERE "id" = $1`,
      [delNegocioA.resena]
    );
    expect(resena).toMatchObject({ status: "PUBLICADA", comment: "Muy bien" });
    expect(resena.response ?? null).toBeNull();
  });

  // Control, al final porque escribe: las lecturas con parámetros son públicas
  // aquí, así que lo que prueba que la matriz apunta bien es que el dueño del
  // negocio A sí puede responder, moderar y tocar sus perfiles.
  it("el dueño del negocio A sí gestiona sus reseñas y perfiles", async () => {
    const suyas = rutasConParametros(app).filter((r) => {
      const clave = `${r.metodo} ${r.ruta}`;
      return (
        !DEL_CLIENTE.has(clave) &&
        !ABIERTAS_A_CUALQUIER_USUARIO.has(clave) &&
        // Una posición en la galería propia, que en el negocio A está vacía.
        clave !== "DELETE /business-profiles/gallery/:index"
      );
    });
    expect(suyas.length).toBeGreaterThan(0);
    const fallos: string[] = [];
    for (const r of suyas) {
      const respuesta = await pedir(r, DUENO_A, NEGOCIO_A);
      if (respuesta.status >= 400)
        fallos.push(
          `${r.metodo} ${r.ruta} → ${respuesta.status} ${JSON.stringify(respuesta.error ?? "")}`
        );
    }
    expect(fallos).toEqual([]);
  });
});

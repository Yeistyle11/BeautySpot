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
 * Aislamiento entre negocios por HTTP en payment, con la aplicación real: el
 * dueño del negocio B pide cada cobro, factura y caja del negocio A por su id
 * y tiene que recibir 404 (o 403). Las rutas salen de los controladores.
 *
 * Las rutas `mine/` son del cliente, no del negocio: las barre la matriz (un
 * dueño recibe 403), pero el control de lectura no las cuenta.
 */
describe("Integración: un negocio no alcanza el dinero de otro (HTTP)", () => {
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
    delNegocioA.cobro = await fila("payments", {
      ...enA,
      status: "COMPLETED",
      method: "CASH",
      amount: 50000,
    });
    delNegocioA.factura = await fila("invoices", {
      ...enA,
      payment_id: delNegocioA.cobro,
      number: `F-${randomUUID()}`,
      status: "SENT",
    });
    delNegocioA.caja = await fila("cash_sessions", {
      ...enA,
      branch_id: null,
      opened_at: new Date(),
    });
  }, 90000);

  afterAll(async () => {
    await redis?.quit();
    await app?.close();
  });

  const RECURSO_POR_CONTROLADOR: Record<string, string> = {
    "/payments": "cobro",
    "/invoices/mine": "factura",
    "/invoices": "factura",
    "/cash-register": "caja",
  };
  const RECURSO_POR_PARAMETRO: Record<string, string> = {};

  /** Cuerpos válidos, para que la petición pase el pipe y llegue a la consulta. */
  const CUERPOS: Record<string, () => Record<string, unknown>> = {
    "POST /cash-register/:id/close": () => ({ closingAmount: 0 }),
    "POST /cash-register/:id/movements": () => ({
      type: "IN",
      amount: 1000,
      concept: "Prueba",
    }),
    "PATCH /invoices/:id/status": () => ({ status: "PAID" }),
    "PATCH /payments/:id": () => ({ amount: 40000, reason: "Prueba" }),
    "POST /payments/:id/refund": () => ({
      refundAmount: 1000,
      reason: "Prueba",
    }),
  };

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

  it("el dueño del negocio A lee sus propios cobros, facturas y cajas", async () => {
    // El PDF pide a core los datos del negocio, que aquí no está levantado.
    const lecturas = rutasConParametros(app).filter(
      (r) =>
        r.metodo === "GET" &&
        !r.ruta.includes("/mine/") &&
        !r.ruta.endsWith("/pdf")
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
      const respuesta = await pedir(r, DUENO_B, NEGOCIO_B);
      if (![403, 404].includes(respuesta.status))
        filtraciones.push(
          `${r.metodo} ${r.ruta} → ${respuesta.status} ${JSON.stringify(respuesta.error ?? "")}`
        );
    }
    expect(filtraciones).toEqual([]);
  });

  it("el cobro, la factura y la caja del negocio A siguen como estaban", async () => {
    const [cobro] = await dataSource.query(
      `SELECT "status", "amount"::float AS "amount" FROM "payments" WHERE "id" = $1`,
      [delNegocioA.cobro]
    );
    const [factura] = await dataSource.query(
      `SELECT "status" FROM "invoices" WHERE "id" = $1`,
      [delNegocioA.factura]
    );
    const [caja] = await dataSource.query(
      `SELECT "closed_at" FROM "cash_sessions" WHERE "id" = $1`,
      [delNegocioA.caja]
    );
    const movimientos = await dataSource.query(
      `SELECT 1 FROM "cash_movements" WHERE "cash_session_id" = $1`,
      [delNegocioA.caja]
    );
    expect(cobro).toEqual({ status: "COMPLETED", amount: 50000 });
    expect(factura).toEqual({ status: "SENT" });
    expect(caja).toEqual({ closed_at: null });
    expect(movimientos).toHaveLength(0);
  });
});

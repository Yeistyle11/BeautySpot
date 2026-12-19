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
  rutasConParametros as rutasDe,
  tokenDePrueba,
} from "@beautyspot/nest-common";

const NEGOCIO_A = randomUUID();
const NEGOCIO_B = randomUUID();
const DUENO_A = randomUUID();
const DUENO_B = randomUUID();
const SECRETO = "secreto-de-la-prueba-de-aislamiento-0123456789";

/**
 * Aislamiento entre negocios por HTTP, con la aplicación real: módulos,
 * guards globales, pipes y la base de integración. El dueño del negocio B,
 * autenticado y dentro de su propio negocio, pide cada recurso del negocio A
 * por su id: tiene que responder 404 (o 403), nunca el dato. Los unit tests
 * simulan el repositorio y no ven un `where` sin `businessId`.
 *
 * Las rutas salen de los propios controladores: una ruta nueva con parámetros
 * que la matriz no sepa resolver hace fallar la prueba.
 */
describe("Integración: un negocio no alcanza los recursos de otro (HTTP)", () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let redis: Redis;
  let base: string;
  /** Ids del negocio A, por el nombre con que los piden las rutas. */
  const delNegocioA: Record<string, string> = {};

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRETO;
    // Los barridos periódicos no intervienen.
    process.env.OUTBOX_RELAY_ENABLED = "false";

    // Importado aquí: el módulo lee la configuración al cargarse.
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

    // La versión de sesión de los dos dueños, para que el guard no tenga que
    // preguntarle a auth.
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

    await fila("businesses", { id: NEGOCIO_A, active: true });
    await dataSource.query(`DELETE FROM "businesses" WHERE "id" = $1`, [
      NEGOCIO_B,
    ]);
    await insertarFila(dataSource, "businesses", {
      id: NEGOCIO_B,
      active: true,
    });

    const enA = { business_id: NEGOCIO_A };
    delNegocioA.negocio = NEGOCIO_A;
    const [{ slug }] = await dataSource.query(
      `SELECT "slug" FROM "businesses" WHERE "id" = $1`,
      [NEGOCIO_A]
    );
    delNegocioA.slugDelNegocio = slug;
    delNegocioA.sede = await fila("branches", { ...enA, active: true });
    delNegocioA.cliente = await fila("clients", { ...enA, active: true });
    delNegocioA.otroCliente = await fila("clients", { ...enA, active: true });
    delNegocioA.profesional = await fila("professionals", {
      ...enA,
      active: true,
    });
    delNegocioA.servicio = await fila("services", {
      ...enA,
      active: true,
      duration: 30,
    });
    delNegocioA.categoriaDeProfesional = await fila("professional_categories", {
      ...enA,
    });
    delNegocioA.categoriaDeServicio = await fila("service_categories", {
      ...enA,
    });
    delNegocioA.campo = await fila("campos_de_ficha", {
      ...enA,
      tipo: "texto",
    });
    delNegocioA.horario = await fila("business_hours", { ...enA });
    delNegocioA.diaEspecial = await fila("business_special_days", { ...enA });
    await fila("professional_services", {
      professional_id: delNegocioA.profesional,
      service_id: delNegocioA.servicio,
    });
  }, 90000);

  afterAll(async () => {
    await redis?.quit();
    await app?.close();
  });

  const rutasConParametros = () => rutasDe(app);

  /**
   * Qué recurso del negocio A pide cada parámetro, según el controlador: un
   * `:id` en `/clients` es un cliente, en `/branches` una sede.
   */
  const RECURSO_POR_CONTROLADOR: Record<string, string> = {
    "/clients": "cliente",
    "/professionals": "profesional",
    "/services": "servicio",
    "/branches": "sede",
    "/categories": "categoriaDeProfesional",
    "/service-categories": "categoriaDeServicio",
    "/client-fields": "campo",
    "/business-hours/especiales": "diaEspecial",
    "/business-hours": "horario",
    "/businesses": "negocio",
  };
  const RECURSO_POR_PARAMETRO: Record<string, string> = {
    serviceId: "servicio",
    slug: "slugDelNegocio",
  };

  /**
   * Cuerpo válido de las rutas que validan uno: sin él, la petición moriría en
   * el pipe (400) antes de llegar a la consulta que se quiere probar.
   */
  const CUERPOS: Record<string, () => Record<string, unknown>> = {
    "POST /clients/:id/merge": () => ({
      absorbidoId: delNegocioA.otroCliente,
    }),
    "POST /professionals/:id/services": () => ({
      serviceId: delNegocioA.servicio,
    }),
    "PATCH /professionals/:id/link-user": () => ({ userId: randomUUID() }),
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

  /** Status y error con que responde la ruta, pedida como ese usuario. */
  const pedir = (r: Ruta, usuario: string, negocio: string) =>
    pedirComo(base, {
      metodo: r.metodo,
      url: resolver(r),
      token: tokenDePrueba(SECRETO, { usuario, negocio }),
      negocio,
      cuerpo: CUERPOS[`${r.metodo} ${r.ruta}`]?.(),
    });

  it("encuentra las rutas que barrer", () => {
    const rutas = rutasConParametros();
    expect(rutas.length).toBeGreaterThan(20);
    // Toda ruta con parámetros tiene a qué recurso apuntar.
    for (const r of rutas) expect(() => resolver(r)).not.toThrow();
  });

  // Control: con el dueño del negocio A las lecturas responden. Si no, un 404
  // del otro negocio no probaría nada.
  it("el dueño del negocio A lee sus propios recursos", async () => {
    const lecturas = rutasConParametros().filter((r) => r.metodo === "GET");
    expect(lecturas.length).toBeGreaterThan(0);
    const fallos: string[] = [];
    for (const r of lecturas) {
      const respuesta = await pedir(r, DUENO_A, NEGOCIO_A);
      if (respuesta.status >= 400)
        fallos.push(`${r.metodo} ${r.ruta} → ${respuesta.status}`);
    }
    expect(fallos).toEqual([]);
  });

  it("el dueño del negocio B no alcanza ninguno del negocio A", async () => {
    // Las escrituras y borrados también: un PATCH que no filtra por negocio
    // modifica el dato aunque luego responda error.
    const filtraciones: string[] = [];
    for (const r of rutasConParametros()) {
      const respuesta = await pedir(r, DUENO_B, NEGOCIO_B);
      if (![403, 404].includes(respuesta.status))
        filtraciones.push(
          `${r.metodo} ${r.ruta} → ${respuesta.status} ${JSON.stringify(respuesta.error ?? "")}`
        );
    }
    expect(filtraciones).toEqual([]);
  });

  // Va después del barrido: lo que el negocio B intentó no cambió nada.
  it("los recursos del negocio A siguen intactos", async () => {
    const activos = async (tabla: string, id: string) =>
      (
        await dataSource.query(
          `SELECT "active" FROM "${tabla}" WHERE "id" = $1`,
          [id]
        )
      )[0]?.active;

    expect({
      sede: await activos("branches", delNegocioA.sede),
      servicio: await activos("services", delNegocioA.servicio),
      profesional: await activos("professionals", delNegocioA.profesional),
      cliente: await activos("clients", delNegocioA.cliente),
    }).toEqual({
      sede: true,
      servicio: true,
      profesional: true,
      cliente: true,
    });
  });
});

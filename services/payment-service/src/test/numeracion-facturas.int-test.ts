import { DataSource } from "typeorm";
import {
  FichasDelUsuarioService,
  InternalHttpClient,
  OutboxService,
  ZonaDelNegocioService,
} from "@beautyspot/nest-common";
import { entities } from "../orm-entities";
import { InvoiceEntity } from "../modules/invoices/invoice.entity";
import { InvoicesService } from "../modules/invoices/invoices.service";
import { PdfService } from "../modules/invoices/pdf/pdf.service";

const NEGOCIO_A = "11111111-1111-4111-8111-111111111111";
const NEGOCIO_B = "22222222-2222-4222-8222-222222222222";
const CLIENTE = "33333333-3333-4333-8333-333333333333";

/**
 * Comprueba contra Postgres real que cada negocio lleva su serie de facturas y
 * que dos altas simultaneas obtienen numeros distintos (`npm run test:int`).
 */
describe("Integración: numeración de facturas por negocio", () => {
  let dataSource: DataSource;
  let facturas: InvoicesService;

  /** Factura mínima de una línea para el negocio indicado. */
  const emitir = (businessId: string) =>
    facturas.create(businessId, {
      clientId: CLIENTE,
      items: [{ description: "Corte", quantity: 1, unitPrice: 30000 }],
    });

  beforeAll(async () => {
    dataSource = new DataSource({
      type: "postgres",
      url: process.env.DATABASE_URL,
      entities,
      synchronize: true,
      logging: false,
    });
    await dataSource.initialize();

    const outbox = { enqueue: jest.fn().mockResolvedValue(undefined) };
    facturas = new InvoicesService(
      dataSource.getRepository(InvoiceEntity),
      dataSource.getRepository("invoice_items") as never,
      // Estas facturas se escriben a mano: no hay cobro del que salgan.
      dataSource.getRepository("payments") as never,
      {} as PdfService,
      dataSource,
      outbox as unknown as OutboxService,
      // Aqui solo se emiten facturas; el PDF, que consulta a core, no se genera.
      // Core como respondería: el cliente es del negocio, y el negocio no tiene
      // serie configurada, así que numera con la de por defecto.
      {
        pedir: jest.fn(async (_servicio: string, ruta: string) => {
          if (ruta.startsWith("/internal/clients/names")) {
            const ids = new URL(ruta, "http://core").searchParams.get("ids");
            return [{ id: ids, name: "Cliente" }];
          }
          return { business: {} };
        }),
      } as unknown as InternalHttpClient,
      {
        de: jest.fn().mockResolvedValue("America/Bogota"),
      } as unknown as ZonaDelNegocioService,
      // Aqui no se listan las facturas de ningun cliente.
      {
        de: jest.fn().mockResolvedValue([]),
      } as unknown as FichasDelUsuarioService
    );
  }, 60000);

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
  });

  beforeEach(async () => {
    await dataSource.query(
      'TRUNCATE "invoice_items", "invoices", "invoice_sequences" CASCADE'
    );
  });

  it("dos negocios distintos emiten su primera factura sin chocar", async () => {
    const deA = await emitir(NEGOCIO_A);
    const deB = await emitir(NEGOCIO_B);

    // Cada negocio lleva su propia serie: ambos empiezan por el número uno.
    expect(deA.number).toMatch(/^INV-\d{4}-000001$/);
    expect(deB.number).toBe(deA.number);
    expect(deA.businessId).not.toBe(deB.businessId);
  });

  it("la serie de un negocio avanza sin repetirse", async () => {
    const primera = await emitir(NEGOCIO_A);
    const segunda = await emitir(NEGOCIO_A);
    const tercera = await emitir(NEGOCIO_A);

    expect([primera.number, segunda.number, tercera.number]).toEqual([
      primera.number,
      primera.number.replace(/1$/, "2"),
      primera.number.replace(/1$/, "3"),
    ]);
  });

  it("dos altas simultáneas del mismo negocio reciben números distintos", async () => {
    const emitidas = await Promise.all([
      emitir(NEGOCIO_A),
      emitir(NEGOCIO_A),
      emitir(NEGOCIO_A),
      emitir(NEGOCIO_A),
      emitir(NEGOCIO_A),
    ]);

    const numeros = emitidas.map((f) => f.number);
    expect(new Set(numeros).size).toBe(numeros.length);
  });

  // Una factura sin detalle no es una factura: el PDF y el portal del cliente
  // leen las líneas de la tabla, no del objeto que devolvió el alta.
  it("guarda las líneas de la factura en su tabla", async () => {
    const emitida = await facturas.create(NEGOCIO_A, {
      clientId: CLIENTE,
      items: [
        { description: "Corte", quantity: 1, unitPrice: 30000 },
        { description: "Barba", quantity: 2, unitPrice: 10000 },
      ],
    });

    const guardadas = await dataSource
      .getRepository("invoice_items")
      .find({ where: { invoiceId: emitida.id } });

    expect(guardadas).toHaveLength(2);
    expect(guardadas.map((l) => l.description).sort()).toEqual([
      "Barba",
      "Corte",
    ]);
  });

  it("no consume número si la factura no llega a guardarse", async () => {
    await emitir(NEGOCIO_A);

    await expect(
      facturas.create(NEGOCIO_A, {
        clientId: "no-es-un-uuid",
        items: [{ description: "Corte", quantity: 1, unitPrice: 30000 }],
      })
    ).rejects.toThrow();

    // La reserva del numero va en la misma transaccion que la factura: el
    // intento fallido no deja hueco en la serie.
    const siguiente = await emitir(NEGOCIO_A);
    expect(siguiente.number).toMatch(/000002$/);
  });
});

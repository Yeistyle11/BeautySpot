import { Test } from "@nestjs/testing";
import { DataSource, Repository } from "typeorm";
import { OutboxService } from "@beautyspot/nest-common";
import { getRepositoryToken } from "@nestjs/typeorm";
import { InvoicesService } from "./invoices.service";
import { InvoiceEntity } from "./invoice.entity";
import { InvoiceItemEntity } from "./invoice-item.entity";
import { PaymentEntity } from "../payments/payment.entity";
import { InvoiceStatus } from "@beautyspot/shared-types";
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { PdfService } from "./pdf/pdf.service";
import {
  FichasDelUsuarioService,
  InternalHttpClient,
  ZonaDelNegocioService,
} from "@beautyspot/nest-common";

/** Emisor y receptor tal y como los resuelve el core-service. */
const PERFILES = {
  client: { name: "Juan Pérez", documento: "1020304050" },
  business: {
    name: "Salón Aurora",
    address: "Carrera 7 #12-34",
    phone: "+57 320 000 0000",
    email: "hola@aurora.co",
    facturacion: {
      nit: "901555222-3",
      razonSocial: "Aurora Belleza S.A.S.",
      direccionFiscal: "Carrera 7 #12-34 of. 201",
    },
  },
};

/** Respuesta de core a `/internal/clients/names`: las fichas pedidas son del negocio. */
function fichasDelNegocio(ruta: string): { id: string }[] | undefined {
  if (!ruta.startsWith("/internal/clients/names")) return undefined;
  const ids = new URLSearchParams(ruta.split("?")[1]).get("ids") ?? "";
  return ids
    .split(",")
    .filter(Boolean)
    .map((id) => ({ id }));
}

describe("InvoicesService", () => {
  let service: InvoicesService;
  let mockInvoiceRepo: jest.Mocked<Repository<InvoiceEntity>>;
  let mockPaymentRepo: jest.Mocked<Repository<PaymentEntity>>;
  let mockItemRepo: jest.Mocked<Repository<InvoiceItemEntity>>;
  let mockPdfService: jest.Mocked<PdfService>;
  let mockReservarNumero: jest.Mock;
  let mockHttp: { pedir: jest.Mock; pedirONulo: jest.Mock };
  let mockZonas: { de: jest.Mock };

  const mockInvoiceItem: InvoiceItemEntity = {
    id: "item-123",
    description: "Corte de cabello",
    quantity: 1,
    unitPrice: 30000,
    total: 30000,
    createdAt: new Date(),
    updatedAt: new Date(),
    generateId: () => {},
  } as any;

  const mockInvoice: InvoiceEntity = {
    id: "invoice-123",
    businessId: "business-123",
    clientId: "client-123",
    number: "INV-2024-000001",
    date: "2024-01-15",
    dueDate: "2024-02-14",
    subtotal: 30000,
    taxRate: 0.19,
    tax: 5700,
    total: 35700,
    status: InvoiceStatus.DRAFT,
    notes: "Factura de prueba",
    items: [mockInvoiceItem],
    createdAt: new Date(),
    updatedAt: new Date(),
    generateId: () => {},
  } as any;

  beforeEach(async () => {
    mockInvoiceRepo = {
      create: jest.fn(),
      save: jest.fn(),
      findOne: jest.fn(),
      find: jest.fn(),
      findAndCount: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    } as any;

    mockItemRepo = {
      create: jest.fn(),
    } as any;

    mockPaymentRepo = {
      findOne: jest.fn(),
      exists: jest.fn().mockResolvedValue(false),
    } as any;

    mockPdfService = {
      generateInvoicePdf: jest.fn().mockResolvedValue(Buffer.from("PDF data")),
    } as any;

    mockHttp = {
      // Los perfiles que resuelve core, y la ficha de la factura es del negocio.
      pedir: jest.fn(
        async (_servicio: string, ruta: string) =>
          fichasDelNegocio(ruta) ?? PERFILES
      ),
      // La serie de numeración sale de los datos fiscales del negocio.
      pedirONulo: jest.fn().mockResolvedValue(PERFILES),
    };
    mockZonas = { de: jest.fn().mockResolvedValue("America/Bogota") };

    const mockOutboxSpec = { enqueue: jest.fn().mockResolvedValue(undefined) };
    // La transacción entrega el repositorio simulado y resuelve la reserva del
    // número de factura, que ahora sale de una secuencia por negocio.
    mockReservarNumero = jest.fn().mockResolvedValue([{ last_number: 1 }]);
    const mockDataSourceSpec = {
      transaction: jest.fn((cb) =>
        cb({
          getRepository: jest.fn().mockReturnValue(mockInvoiceRepo),
          query: mockReservarNumero,
        })
      ),
    };

    const module = await Test.createTestingModule({
      providers: [
        { provide: DataSource, useValue: mockDataSourceSpec },
        { provide: OutboxService, useValue: mockOutboxSpec },
        InvoicesService,
        {
          provide: getRepositoryToken(InvoiceEntity),
          useValue: mockInvoiceRepo,
        },
        {
          provide: getRepositoryToken(InvoiceItemEntity),
          useValue: mockItemRepo,
        },
        {
          provide: getRepositoryToken(PaymentEntity),
          useValue: mockPaymentRepo,
        },
        {
          provide: PdfService,
          useValue: mockPdfService,
        },
        {
          provide: InternalHttpClient,
          useValue: mockHttp,
        },
        {
          provide: ZonaDelNegocioService,
          useValue: mockZonas,
        },
        {
          // Resolutor real sobre el core simulado.
          provide: FichasDelUsuarioService,
          useFactory: () =>
            new FichasDelUsuarioService(
              mockHttp as unknown as InternalHttpClient
            ),
        },
      ],
    }).compile();

    service = module.get<InvoicesService>(InvoicesService);
  });

  describe("create", () => {
    it("debería crear una factura exitosamente", async () => {
      const dto = {
        clientId: "client-123",
        items: [
          { description: "Corte de cabello", quantity: 1, unitPrice: 30000 },
          { description: "Barba", quantity: 1, unitPrice: 20000 },
        ],
        notes: "Factura de prueba",
      };

      mockItemRepo.create.mockReturnValue(mockInvoiceItem);
      mockInvoiceRepo.create.mockReturnValue(mockInvoice);
      mockInvoiceRepo.save.mockResolvedValue(mockInvoice);

      const result = await service.create("business-123", dto);

      expect(mockReservarNumero).toHaveBeenCalled();
      expect(mockItemRepo.create).toHaveBeenCalledTimes(2);
      expect(mockInvoiceRepo.create).toHaveBeenCalled();
      expect(mockInvoiceRepo.save).toHaveBeenCalledWith(mockInvoice);
      expect(result).toEqual(mockInvoice);
    });

    // Tres líneas de 0,10 sumaban 0,30000000000000004 de subtotal: la factura
    // impresa no sumaba lo que decía.
    it("redondea cada línea y suma lo redondeado", async () => {
      mockItemRepo.create.mockImplementation(
        (item) => item as InvoiceItemEntity
      );
      mockInvoiceRepo.create.mockReturnValue(mockInvoice);
      mockInvoiceRepo.save.mockResolvedValue(mockInvoice);

      await service.create("business-123", {
        clientId: "client-123",
        items: [
          { description: "A", quantity: 1, unitPrice: 0.1 },
          { description: "B", quantity: 1, unitPrice: 0.1 },
          { description: "C", quantity: 3, unitPrice: 0.333 },
        ],
      });

      const creada = mockInvoiceRepo.create.mock.calls[0][0] as {
        items: { total: number }[];
        subtotal: number;
        tax: number;
        total: number;
      };
      expect(creada.items.map((i) => i.total)).toEqual([0.1, 0.1, 1]);
      expect(creada.subtotal).toBe(1.2);
      expect(creada.total).toBe(Math.round((1.2 + creada.tax) * 100) / 100);
    });

    describe("la fecha sale del huso del negocio", () => {
      // 01:00 UTC del 16 son las 20:00 del 15 en Bogota: mirar el reloj del
      // servidor fecharia la factura un dia por delante.
      beforeEach(() => {
        jest.useFakeTimers().setSystemTime(new Date("2024-01-16T01:00:00Z"));
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      const dto = {
        clientId: "client-123",
        items: [{ description: "Corte", quantity: 1, unitPrice: 30000 }],
      };

      beforeEach(() => {
        mockItemRepo.create.mockReturnValue(mockInvoiceItem);
        mockInvoiceRepo.create.mockReturnValue(mockInvoice);
        mockInvoiceRepo.save.mockResolvedValue(mockInvoice);
      });

      it("fecha la factura en el día del negocio, no en el del servidor", async () => {
        await service.create("business-123", dto);

        expect(mockZonas.de).toHaveBeenCalledWith("business-123");
        expect(mockInvoiceRepo.create.mock.calls[0][0].date).toBe("2024-01-15");
      });

      it("cuenta el vencimiento desde el día de emisión", async () => {
        await service.create("business-123", dto);

        const creada = mockInvoiceRepo.create.mock.calls[0][0];
        expect(creada.dueDate).toBe("2024-02-14");
        expect(creada.status).toBe(InvoiceStatus.DRAFT);
      });

      it("respeta la fecha que venga en el cuerpo", async () => {
        await service.create("business-123", { ...dto, date: "2024-03-01" });

        const creada = mockInvoiceRepo.create.mock.calls[0][0];
        expect(creada.date).toBe("2024-03-01");
        expect(creada.dueDate).toBe("2024-03-31");
      });
    });

    it("guarda el desglose del impuesto, no solo el total", async () => {
      const dto = {
        clientId: "client-123",
        items: [{ description: "Corte", quantity: 1, unitPrice: 100000 }],
      };

      mockItemRepo.create.mockReturnValue(mockInvoiceItem);
      mockInvoiceRepo.create.mockReturnValue(mockInvoice);
      mockInvoiceRepo.save.mockResolvedValue(mockInvoice);

      await service.create("business-123", dto);

      const createCall = mockInvoiceRepo.create.mock.calls[0][0];
      expect(createCall).toMatchObject({
        subtotal: 100000,
        taxRate: 0.19,
        tax: 19000,
        total: 119000,
      });
      // El total tiene que ser exactamente la suma de sus partes.
      expect(createCall.total).toBe(createCall.subtotal! + createCall.tax!);
    });

    it("debería calcular la base imponible sumando las líneas", async () => {
      const dto = {
        clientId: "client-123",
        items: [
          { description: "Corte", quantity: 2, unitPrice: 30000 },
          { description: "Barba", quantity: 1, unitPrice: 20000 },
        ],
      };

      mockItemRepo.create.mockReturnValue(mockInvoiceItem);
      mockInvoiceRepo.create.mockReturnValue(mockInvoice);
      mockInvoiceRepo.save.mockResolvedValue(mockInvoice);

      await service.create("business-123", dto);

      const createCall = mockInvoiceRepo.create.mock.calls[0][0];
      expect(createCall.subtotal).toBe(80000);
    });

    it("debería numerar la factura con la serie del negocio", async () => {
      const dto = {
        clientId: "client-123",
        items: [{ description: "Corte", quantity: 1, unitPrice: 30000 }],
      };

      mockReservarNumero.mockResolvedValue([{ last_number: 6 }]);
      mockItemRepo.create.mockReturnValue(mockInvoiceItem);
      mockInvoiceRepo.create.mockReturnValue(mockInvoice);
      mockInvoiceRepo.save.mockResolvedValue(mockInvoice);

      await service.create("business-123", dto);

      // La serie es de cada negocio, así que el número se reserva contra la
      // secuencia de ese negocio, no contando las facturas de la tabla.
      const [sql, parametros] = mockReservarNumero.mock.calls[0];
      expect(sql).toContain("invoice_sequences");
      expect(parametros[0]).toBe("business-123");

      const createCall = mockInvoiceRepo.create.mock.calls[0][0];
      expect(createCall.number).toMatch(/^INV-\d{4}-000006$/);
    });

    it("debería reservar el número dentro de la transacción de la factura", async () => {
      const dto = {
        clientId: "client-123",
        items: [{ description: "Corte", quantity: 1, unitPrice: 30000 }],
      };

      mockItemRepo.create.mockReturnValue(mockInvoiceItem);
      mockInvoiceRepo.create.mockReturnValue(mockInvoice);
      mockInvoiceRepo.save.mockRejectedValue(new Error("fallo al guardar"));

      await expect(service.create("business-123", dto)).rejects.toThrow();

      // Reservarlo fuera dejaría un hueco en la serie cada vez que el guardado
      // fallara.
      expect(mockReservarNumero).toHaveBeenCalled();
    });
  });

  describe("findByBusiness", () => {
    const paginacion = {
      page: 1,
      limit: 20,
      offset: 0,
      sort: "createdAt",
      order: "DESC" as const,
    };

    it("debería retornar facturas del negocio paginadas", async () => {
      const invoices = [mockInvoice];
      mockInvoiceRepo.findAndCount.mockResolvedValue([invoices, 1]);

      const result = await service.findByBusiness(
        "business-123",
        {},
        paginacion
      );

      expect(mockInvoiceRepo.findAndCount).toHaveBeenCalledWith({
        where: { businessId: "business-123" },
        relations: ["items"],
        skip: 0,
        take: 20,
        order: { createdAt: "DESC" },
      });
      expect(result.data).toEqual(invoices);
      expect(result.meta.total).toBe(1);
    });

    it("debería acotar el número de facturas devueltas", async () => {
      mockInvoiceRepo.findAndCount.mockResolvedValue([[mockInvoice], 5000]);

      await service.findByBusiness(
        "business-123",
        {},
        { ...paginacion, limit: 50, offset: 100, page: 3 }
      );

      expect(mockInvoiceRepo.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 100, take: 50 })
      );
    });

    it("debería filtrar por estado", async () => {
      mockInvoiceRepo.findAndCount.mockResolvedValue([[mockInvoice], 1]);

      await service.findByBusiness(
        "business-123",
        { status: InvoiceStatus.PAID },
        paginacion
      );

      expect(mockInvoiceRepo.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { businessId: "business-123", status: InvoiceStatus.PAID },
        })
      );
    });

    it("debería filtrar por rango de fechas", async () => {
      mockInvoiceRepo.findAndCount.mockResolvedValue([[mockInvoice], 1]);

      await service.findByBusiness(
        "business-123",
        { from: "2026-01-01", to: "2026-01-31" },
        paginacion
      );

      expect(mockInvoiceRepo.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ createdAt: expect.anything() }),
        })
      );
    });
  });

  describe("findById", () => {
    it("debería retornar factura por ID", async () => {
      mockInvoiceRepo.findOne.mockResolvedValue(mockInvoice);

      const result = await service.findById("invoice-123", "business-123");

      expect(mockInvoiceRepo.findOne).toHaveBeenCalledWith({
        where: { id: "invoice-123", businessId: "business-123" },
        relations: ["items"],
      });
      expect(result).toEqual(mockInvoice);
    });

    it("debería lanzar NotFoundException si la factura no existe", async () => {
      mockInvoiceRepo.findOne.mockResolvedValue(null);

      await expect(
        service.findById("non-existent", "business-123")
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.findById("non-existent", "business-123")
      ).rejects.toThrow("Factura no encontrada");
    });
  });

  describe("updateStatus", () => {
    /** Deja la factura en el estado indicado antes de intentar la transición. */
    const facturaEn = (status: InvoiceStatus) =>
      mockInvoiceRepo.findOne.mockResolvedValue({
        ...mockInvoice,
        status,
      } as any);

    it("debería actualizar el estado de la factura", async () => {
      mockInvoiceRepo.update.mockResolvedValue({ affected: 1 } as any);
      facturaEn(InvoiceStatus.SENT);

      await service.updateStatus(
        "invoice-123",
        "business-123",
        InvoiceStatus.PAID
      );

      expect(mockInvoiceRepo.update).toHaveBeenCalledWith(
        { id: "invoice-123", businessId: "business-123" },
        { status: InvoiceStatus.PAID }
      );
    });

    it("emite un borrador antes de darlo por pagado", async () => {
      mockInvoiceRepo.update.mockResolvedValue({ affected: 1 } as any);
      facturaEn(InvoiceStatus.DRAFT);

      await expect(
        service.updateStatus("invoice-123", "business-123", InvoiceStatus.SENT)
      ).resolves.toBeDefined();
    });

    it.each([
      [InvoiceStatus.DRAFT, InvoiceStatus.PAID],
      [InvoiceStatus.PAID, InvoiceStatus.DRAFT],
      [InvoiceStatus.CANCELLED, InvoiceStatus.PAID],
      [InvoiceStatus.PAID, InvoiceStatus.CANCELLED],
    ])("no deja pasar de %s a %s", async (desde, hasta) => {
      facturaEn(desde);

      await expect(
        service.updateStatus("invoice-123", "business-123", hasta)
      ).rejects.toThrow(BadRequestException);
      expect(mockInvoiceRepo.update).not.toHaveBeenCalled();
    });
  });

  describe("generateInvoicePdf", () => {
    it("debería generar PDF de factura", async () => {
      mockInvoiceRepo.findOne.mockResolvedValue(mockInvoice);
      mockPdfService.generateInvoicePdf.mockResolvedValue(
        Buffer.from("PDF data")
      );

      const result = await service.generateInvoicePdf(
        "invoice-123",
        "business-123"
      );

      expect(mockPdfService.generateInvoicePdf).toHaveBeenCalledWith(
        expect.objectContaining({
          invoiceNumber: mockInvoice.number,
          invoiceDate: expect.any(Date),
          dueDate: expect.any(Date),
          total: Number(mockInvoice.total),
        })
      );
      expect(Buffer.isBuffer(result)).toBe(true);
    });

    it("imprime el desglose tal y como se guardó al emitir", async () => {
      mockInvoiceRepo.findOne.mockResolvedValue(mockInvoice);
      mockPdfService.generateInvoicePdf.mockResolvedValue(
        Buffer.from("PDF data")
      );

      await service.generateInvoicePdf("invoice-123", "business-123");

      // Los importes salen de la factura, no de deducirlos del total.
      const pdfData = mockPdfService.generateInvoicePdf.mock.calls[0][0];
      expect(pdfData).toMatchObject({
        subtotal: 30000,
        taxRate: 0.19,
        tax: 5700,
        total: 35700,
      });
      expect(pdfData.subtotal + pdfData.tax).toBe(pdfData.total);
    });

    it("identifica al negocio emisor y al cliente reales", async () => {
      mockInvoiceRepo.findOne.mockResolvedValue(mockInvoice);

      await service.generateInvoicePdf("invoice-123", "business-123");

      const pdfData = mockPdfService.generateInvoicePdf.mock.calls[0][0];
      expect(pdfData.business).toMatchObject({
        // La razón social y la dirección fiscal mandan sobre las comerciales.
        name: "Aurora Belleza S.A.S.",
        nit: "901555222-3",
        address: "Carrera 7 #12-34 of. 201",
        email: "hola@aurora.co",
      });
      expect(pdfData.client).toEqual({
        name: "Juan Pérez",
        document: "1020304050",
      });
      expect(mockHttp.pedir).toHaveBeenCalledWith(
        "core",
        expect.stringContaining("/internal/profiles/resolve")
      );
    });

    it("cae al nombre comercial cuando no hay datos fiscales configurados", async () => {
      mockInvoiceRepo.findOne.mockResolvedValue(mockInvoice);
      mockHttp.pedir.mockResolvedValue({
        client: null,
        business: { ...PERFILES.business, facturacion: {} },
      });

      await service.generateInvoicePdf("invoice-123", "business-123");

      const pdfData = mockPdfService.generateInvoicePdf.mock.calls[0][0];
      expect(pdfData.business).toMatchObject({
        name: "Salón Aurora",
        nit: "",
        address: "Carrera 7 #12-34",
      });
      // Sin cliente resuelto se deja en blanco, nunca un documento inventado.
      expect(pdfData.client).toEqual({ name: "", document: "" });
    });

    it("no emite la factura si no puede resolver al negocio", async () => {
      mockInvoiceRepo.findOne.mockResolvedValue(mockInvoice);
      mockHttp.pedir.mockResolvedValue({ client: null, business: null });

      await expect(
        service.generateInvoicePdf("invoice-123", "business-123")
      ).rejects.toThrow(NotFoundException);
      expect(mockPdfService.generateInvoicePdf).not.toHaveBeenCalled();
    });

    it("debería lanzar NotFoundException si la factura no existe", async () => {
      mockInvoiceRepo.findOne.mockResolvedValue(null);

      await expect(
        service.generateInvoicePdf("non-existent", "business-123")
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe("facturas del cliente", () => {
    const paginacion = { page: 1, limit: 20, offset: 0 } as never;

    it("acota a las fichas del usuario", async () => {
      mockHttp.pedir.mockResolvedValue([{ id: "cli-1" }, { id: "cli-2" }]);
      mockInvoiceRepo.findAndCount.mockResolvedValue([[], 0]);

      await service.findByClientUser("user-1", paginacion);

      expect(mockInvoiceRepo.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { clientId: expect.anything() },
        })
      );
    });

    it("no consulta nada si el usuario no tiene fichas", async () => {
      mockHttp.pedir.mockResolvedValue([]);

      const resultado = await service.findByClientUser("user-1", paginacion);

      expect(resultado.data).toEqual([]);
      expect(mockInvoiceRepo.findAndCount).not.toHaveBeenCalled();
    });

    // Una caida de core no puede pasar por "no tienes facturas".
    it("falla en vez de decir que no hay facturas si core no responde", async () => {
      mockHttp.pedir.mockRejectedValue(new Error("core no responde"));

      await expect(
        service.findByClientUser("user-1", paginacion)
      ).rejects.toThrow("core no responde");
      expect(mockInvoiceRepo.findAndCount).not.toHaveBeenCalled();
    });

    it("no deja descargar la factura de otro", async () => {
      mockHttp.pedir.mockResolvedValue([{ id: "cli-1" }]);
      mockInvoiceRepo.findOne.mockResolvedValue(null);

      await expect(
        service.generateMyInvoicePdf("invoice-de-otro", "user-1")
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe("emitir desde un cobro", () => {
    /** Cobro completado de una cita, tal como lo devuelve el repositorio. */
    const cobro = {
      id: "pay-1",
      businessId: "business-123",
      clientId: "client-123",
      appointmentId: "appt-1",
      amount: 119000,
      status: "COMPLETED",
    };

    beforeEach(() => {
      mockInvoiceRepo.create.mockImplementation((datos) => datos as never);
      // La guardada conserva sus líneas, que es lo que devuelve el save real.
      mockInvoiceRepo.save.mockImplementation((factura) =>
        Promise.resolve({ ...factura, id: "inv-1" } as never)
      );
      mockInvoiceRepo.exists = jest.fn().mockResolvedValue(false) as never;
      mockItemRepo.create.mockImplementation((item) => item as never);
      mockPaymentRepo.findOne.mockResolvedValue(cobro as never);
    });

    // Lo cobrado en el mostrador lleva el impuesto dentro: sumarlo encima
    // dejaria la factura pidiendo mas de lo que el cliente ya pago.
    it("el total de la factura es exactamente lo que se cobró", async () => {
      mockHttp.pedirONulo.mockResolvedValue(null);

      const factura = await service.create("business-123", {
        paymentId: "pay-1",
      });

      expect(factura.total).toBe(119000);
      expect(factura.subtotal).toBe(100000);
      expect(factura.tax).toBe(19000);
      expect(factura.subtotal + factura.tax).toBe(factura.total);
    });

    it("guarda de qué cobro salió", async () => {
      mockHttp.pedirONulo.mockResolvedValue(null);

      const factura = await service.create("business-123", {
        paymentId: "pay-1",
      });

      expect(factura.paymentId).toBe("pay-1");
    });

    it("las líneas son los servicios de la cita", async () => {
      mockHttp.pedirONulo.mockImplementation((servicio: string) =>
        servicio === "booking"
          ? Promise.resolve({
              clientId: "client-123",
              totalAmount: 119000,
              services: [
                { serviceId: "s1", name: "Corte", price: 59500, duration: 30 },
                { serviceId: "s2", name: "Barba", price: 59500, duration: 30 },
              ],
            })
          : Promise.resolve(null)
      );

      const factura = await service.create("business-123", {
        paymentId: "pay-1",
      });

      expect(factura.items.map((i) => i.description)).toEqual([
        "Corte",
        "Barba",
      ]);
      expect(factura.total).toBe(119000);
    });

    // Un descuento o un canje deja los precios de la cita por encima de lo
    // cobrado, y la factura tiene que cuadrar con lo que se pago.
    it("no usa los precios de la cita si no suman lo cobrado", async () => {
      mockHttp.pedirONulo.mockImplementation((servicio: string) =>
        servicio === "booking"
          ? Promise.resolve({
              clientId: "client-123",
              totalAmount: 150000,
              services: [
                { serviceId: "s1", name: "Corte", price: 150000, duration: 30 },
              ],
            })
          : Promise.resolve(null)
      );

      const factura = await service.create("business-123", {
        paymentId: "pay-1",
      });

      expect(factura.items).toHaveLength(1);
      expect(factura.items[0].description).toBe("Servicios prestados");
      expect(factura.total).toBe(119000);
    });

    it("un cobro suelto se factura como una sola línea", async () => {
      mockPaymentRepo.findOne.mockResolvedValue({
        ...cobro,
        appointmentId: null,
      } as never);
      mockHttp.pedirONulo.mockResolvedValue(null);

      const factura = await service.create("business-123", {
        paymentId: "pay-1",
      });

      expect(factura.items).toHaveLength(1);
      expect(mockHttp.pedirONulo).not.toHaveBeenCalledWith(
        "booking",
        expect.anything()
      );
    });

    it("de un cobro devuelto en parte factura lo que se quedó el negocio", async () => {
      mockPaymentRepo.findOne.mockResolvedValue({
        ...cobro,
        status: "PARTIALLY_REFUNDED",
        refundAmount: 19000,
      } as never);
      mockHttp.pedirONulo.mockResolvedValue(null);

      const factura = await service.create("business-123", {
        paymentId: "pay-1",
      });

      expect(factura.total).toBe(100000);
      expect(factura.subtotal + factura.tax).toBe(100000);
    });

    it("no factura un cobro que no está completado", async () => {
      mockPaymentRepo.findOne.mockResolvedValue({
        ...cobro,
        status: "REFUNDED",
      } as never);

      await expect(
        service.create("business-123", { paymentId: "pay-1" })
      ).rejects.toThrow(BadRequestException);
    });

    it("no factura un cobro de otro negocio", async () => {
      mockPaymentRepo.findOne.mockResolvedValue(null);

      await expect(
        service.create("business-123", { paymentId: "pay-ajeno" })
      ).rejects.toThrow(NotFoundException);
    });

    it("no factura dos veces el mismo cobro", async () => {
      mockInvoiceRepo.exists = jest.fn().mockResolvedValue(true) as never;

      await expect(
        service.create("business-123", { paymentId: "pay-1" })
      ).rejects.toThrow(ConflictException);
    });

    it("sin cobro ni líneas no hay factura que emitir", async () => {
      await expect(service.create("business-123", {})).rejects.toThrow(
        BadRequestException
      );
    });
  });

  describe("tasa de impuesto del negocio", () => {
    beforeEach(() => {
      mockInvoiceRepo.create.mockImplementation((datos) => datos as never);
      // La guardada conserva sus líneas, que es lo que devuelve el save real.
      mockInvoiceRepo.save.mockImplementation((factura) =>
        Promise.resolve({ ...factura, id: "inv-1" } as never)
      );
      mockItemRepo.create.mockImplementation((item) => item as never);
    });

    /** Core resuelve el negocio con estos datos fiscales. */
    function conFacturacion(facturacion: object | undefined) {
      mockHttp.pedir.mockImplementation(
        async (_servicio: string, ruta: string) =>
          fichasDelNegocio(ruta) ?? { business: { facturacion } }
      );
    }

    it("aplica y congela la que el negocio tiene configurada", async () => {
      conFacturacion({ tasaDeImpuesto: 5 });

      const factura = await service.create("business-123", {
        clientId: "client-123",
        items: [{ description: "Corte", quantity: 1, unitPrice: 100000 }],
      });

      expect(factura.taxRate).toBe(0.05);
      expect(factura.tax).toBe(5000);
      expect(factura.total).toBe(105000);
    });

    // Un negocio exento factura sin impuesto, que hoy era imposible.
    it("admite el cero, que es facturar sin impuesto", async () => {
      conFacturacion({ tasaDeImpuesto: 0 });

      const factura = await service.create("business-123", {
        clientId: "client-123",
        items: [{ description: "Corte", quantity: 1, unitPrice: 100000 }],
      });

      expect(factura.tax).toBe(0);
      expect(factura.total).toBe(100000);
    });

    // Un documento fiscal no se reescribe: numerarlo con la serie y el IVA de
    // serie porque core no respondió sería emitirlo con datos equivocados.
    it("si core no responde, no emite la factura", async () => {
      mockHttp.pedir.mockImplementation(
        async (_servicio: string, ruta: string) => {
          if (ruta.startsWith("/internal/profiles/resolve")) {
            throw new ServiceUnavailableException(
              "core-service no está disponible"
            );
          }
          return fichasDelNegocio(ruta) ?? null;
        }
      );

      await expect(
        service.create("business-123", {
          clientId: "client-123",
          items: [{ description: "Corte", quantity: 1, unitPrice: 100000 }],
        })
      ).rejects.toThrow(ServiceUnavailableException);
      expect(mockReservarNumero).not.toHaveBeenCalled();
      expect(mockInvoiceRepo.save).not.toHaveBeenCalled();
    });

    it("sin configurar, el IVA colombiano", async () => {
      conFacturacion(undefined);

      const factura = await service.create("business-123", {
        clientId: "client-123",
        items: [{ description: "Corte", quantity: 1, unitPrice: 100000 }],
      });

      expect(factura.taxRate).toBe(0.19);
    });
  });
});

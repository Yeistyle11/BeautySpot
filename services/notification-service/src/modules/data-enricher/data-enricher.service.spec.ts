import { Test } from "@nestjs/testing";
import { InternalHttpClient } from "@beautyspot/nest-common";
import { DataEnricherService } from "./data-enricher.service";

describe("DataEnricherService", () => {
  let service: DataEnricherService;
  let mockHttp: { pedir: jest.Mock };

  beforeEach(async () => {
    mockHttp = { pedir: jest.fn() };

    const module = await Test.createTestingModule({
      providers: [
        DataEnricherService,
        { provide: InternalHttpClient, useValue: mockHttp },
      ],
    }).compile();

    service = module.get<DataEnricherService>(DataEnricherService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe("enrichAppointmentParticipants", () => {
    it("debería resolver datos de client, professional y business", async () => {
      const mockResponse = {
        client: { name: "Juan", email: "juan@test.com", userId: "user-1" },
        professional: { name: "Ana" },
        business: { name: "Professional", address: "Calle 1", phone: "123" },
      };
      mockHttp.pedir.mockResolvedValue(mockResponse);

      const result = await service.enrichAppointmentParticipants(
        "client-1",
        "prof-1",
        "biz-1"
      );

      expect(result).toEqual({
        clientName: "Juan",
        clientEmail: "juan@test.com",
        clientUserId: "user-1",
        professionalName: "Ana",
        businessName: "Professional",
        businessAddress: "Calle 1",
        businessPhone: "123",
        // Sin huso resuelto, el de por defecto.
        businessTimezone: "America/Bogota",
      });
      expect(mockHttp.pedir).toHaveBeenCalledWith(
        "core",
        expect.stringContaining("/internal/profiles/resolve")
      );
    });

    it("debería usar fallbacks cuando core-service responde con nulls", async () => {
      mockHttp.pedir.mockResolvedValue({
        client: null,
        professional: null,
        business: null,
      });

      const result = await service.enrichAppointmentParticipants(
        "client-1",
        "prof-1",
        "biz-1"
      );

      expect(result.clientName).toBe("Cliente");
      expect(result.clientEmail).toBe("");
      expect(result.professionalName).toBe("Profesional");
      expect(result.businessName).toBe("BeautySpot");
    });

    // Sin core no se sabe a quién escribir: avisar con datos de relleno
    // sería dar el aviso por enviado sin que llegue a nadie.
    it("lanza si core no responde, para que el evento se reintente", async () => {
      mockHttp.pedir.mockRejectedValue(new Error("core-service respondió 503"));

      await expect(
        service.enrichAppointmentParticipants("client-1", "prof-1", "biz-1")
      ).rejects.toThrow("503");
    });
  });

  describe("enrichClientAndBusiness", () => {
    it("resuelve cliente y negocio en una sola consulta", async () => {
      mockHttp.pedir.mockResolvedValue({
        client: { name: "Juan", email: "juan@test.com", userId: "user-1" },
        professional: null,
        business: { name: "Elite", address: "Av 2", phone: "555" },
      });

      await expect(
        service.enrichClientAndBusiness("client-1", "biz-1")
      ).resolves.toEqual({
        clientName: "Juan",
        clientEmail: "juan@test.com",
        clientUserId: "user-1",
        businessName: "Elite",
        businessAddress: "Av 2",
        businessPhone: "555",
      });
      expect(mockHttp.pedir).toHaveBeenCalledTimes(1);
      expect(mockHttp.pedir.mock.calls[0][1]).toContain("clientId=client-1");
      expect(mockHttp.pedir.mock.calls[0][1]).toContain("businessId=biz-1");
    });

    it("con una ficha que ya no existe, usa los de reserva", async () => {
      mockHttp.pedir.mockResolvedValue({
        client: null,
        professional: null,
        business: null,
      });

      const datos = await service.enrichClientAndBusiness("x", "biz-1");

      expect(datos.clientEmail).toBe("");
      expect(datos.clientUserId).toBeNull();
      expect(datos.clientName).toBe("Cliente");
    });
  });

  describe("enrichUserContact", () => {
    it("pide el contacto a auth con el 404 como nulo", async () => {
      mockHttp.pedir.mockResolvedValue({ email: "a@b.co", name: "Ana" });

      await expect(service.enrichUserContact("user-1")).resolves.toEqual({
        email: "a@b.co",
        name: "Ana",
      });
      expect(mockHttp.pedir).toHaveBeenCalledWith(
        "auth",
        "/internal/users/user-1/contacto",
        { noEncontradoComoNulo: true }
      );
    });
  });

  describe("enrichBusinessData", () => {
    it("debería retornar los datos del negocio", async () => {
      mockHttp.pedir.mockResolvedValue({
        client: null,
        professional: null,
        business: { name: "Elite", address: "Av 2", phone: "555" },
      });

      const result = await service.enrichBusinessData("biz-1");

      expect(result).toEqual({
        businessName: "Elite",
        businessAddress: "Av 2",
        businessPhone: "555",
      });
    });
  });
});

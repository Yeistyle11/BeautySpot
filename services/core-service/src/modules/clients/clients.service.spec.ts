import { Test, TestingModule } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import { DataSource, In, Repository } from "typeorm";
import { OutboxService, InternalHttpClient } from "@beautyspot/nest-common";
import { ClientsService } from "./clients.service";
import { BusinessConfigService } from "../business-config/business-config.service";
import { ProfessionalsService } from "../professionals/professionals.service";
import { Client } from "../../entities/client.entity";
import {
  CampoDeFicha,
  TipoDeCampo,
} from "../../entities/campo-de-ficha.entity";
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";

describe("ClientsService", () => {
  let service: ClientsService;
  let mockRepo: jest.Mocked<Repository<Client>>;
  let mockAliasQb: { where: jest.Mock; andWhere: jest.Mock; getOne: jest.Mock };
  let mockOutbox: { enqueue: jest.Mock };
  let mockCamposRepo: jest.Mocked<Repository<CampoDeFicha>>;
  let mockConfig: { leer: jest.Mock };
  let mockProfessionals: { findByUserId: jest.Mock };
  let mockHttp: { pedir: jest.Mock; pedirONulo: jest.Mock };

  const mockClient: Client = {
    id: "client-123",
    businessId: "business-123",
    userId: "user-123",
    name: "Juan Pérez",
    email: "juan@example.com",
    phone: "+573001234567",
    documento: "1020304050",
    notes: "",
    tags: [],
    loyaltyPoints: 100,
    noShowCount: 0,
    birthDate: null,
    birthdayGreetedYear: null,
    active: true,
    ficha: null,
    anonymizedAt: null,
    mergedIntoId: null,
    mergedAt: null,
    aliasEmails: null,
    aliasPhones: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    business: {} as any,
    generateId: () => {},
  };

  beforeEach(async () => {
    // El cotejo por alias consulta con un query builder; por defecto no
    // encuentra ninguna ficha que haya heredado ese contacto.
    mockAliasQb = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(null),
    };

    mockRepo = {
      create: jest.fn(),
      save: jest.fn(),
      findOne: jest.fn(),
      find: jest.fn(),
      findAndCount: jest.fn().mockResolvedValue([[], 0]),
      update: jest.fn(),
      increment: jest.fn(),
      createQueryBuilder: jest.fn(() => mockAliasQb),
    } as any;

    // Sin campos definidos, la ficha no se valida contra nada.
    mockCamposRepo = { find: jest.fn().mockResolvedValue([]) } as any;

    mockOutbox = { enqueue: jest.fn().mockResolvedValue(undefined) };
    // Sin escala guardada, el nivel sale de los niveles por defecto.
    mockConfig = { leer: jest.fn().mockResolvedValue({}) };
    mockProfessionals = { findByUserId: jest.fn() };
    // Por defecto la cuenta no tiene fecha de nacimiento.
    mockHttp = {
      pedir: jest.fn(),
      pedirONulo: jest.fn().mockResolvedValue(null),
    };
    // La transacción entrega el mismo repositorio simulado del test.
    const mockDataSource = {
      transaction: jest.fn((cb: (m: unknown) => unknown) =>
        cb({ getRepository: jest.fn().mockReturnValue(mockRepo) })
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ClientsService,
        {
          provide: getRepositoryToken(Client),
          useValue: mockRepo,
        },
        {
          provide: getRepositoryToken(CampoDeFicha),
          useValue: mockCamposRepo,
        },
        { provide: DataSource, useValue: mockDataSource },
        { provide: OutboxService, useValue: mockOutbox },
        { provide: BusinessConfigService, useValue: mockConfig },
        { provide: ProfessionalsService, useValue: mockProfessionals },
        { provide: InternalHttpClient, useValue: mockHttp },
      ],
    }).compile();

    service = module.get<ClientsService>(ClientsService);
  });

  describe("create", () => {
    it("debería crear un cliente exitosamente", async () => {
      const data = {
        name: "Juan Pérez",
        email: "juan@example.com",
        phone: "+573001234567",
      };

      mockRepo.create.mockReturnValue(mockClient);
      mockRepo.save.mockResolvedValue(mockClient);

      const result = await service.create("business-123", data);

      expect(mockRepo.create).toHaveBeenCalledWith({
        ...data,
        businessId: "business-123",
      });
      expect(mockRepo.save).toHaveBeenCalledWith(mockClient);
      expect(result).toEqual(mockClient);
    });

    // El evento es lo que alimenta el contador de clientes nuevos de analytics.
    it("encola el evento de cliente creado en la misma transacción", async () => {
      mockRepo.create.mockReturnValue(mockClient);
      mockRepo.save.mockResolvedValue(mockClient);

      await service.create("business-123", { name: "Juan Pérez" });

      expect(mockOutbox.enqueue).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          eventType: "core.client.created",
          aggregateId: mockClient.id,
          payload: expect.objectContaining({
            clientId: mockClient.id,
            businessId: "business-123",
          }),
        })
      );
    });

    // El mismo móvil dictado con indicativo en el marketplace y sin él en el
    // mostrador es una sola persona, no dos fichas.
    it("reconoce la ficha existente aunque el teléfono se escriba de otra forma", async () => {
      mockRepo.findOne.mockResolvedValue(mockClient as any);

      await expect(
        service.create("business-123", {
          name: "Ana",
          phone: "+57 300 123 4567",
        })
      ).rejects.toThrow(ConflictException);
    });

    it("coteja el teléfono contra sus formas equivalentes", async () => {
      mockRepo.findOne.mockResolvedValue(null);
      mockRepo.create.mockReturnValue(mockClient);
      mockRepo.save.mockResolvedValue(mockClient);

      await service.create("business-123", {
        name: "Ana",
        phone: "3009998877",
      });

      const criterios = (mockRepo.findOne.mock.calls[0][0] as any).where;
      expect(criterios).toEqual([
        {
          businessId: "business-123",
          phone: In([
            "+573009998877",
            "573009998877",
            "00573009998877",
            "3009998877",
          ]),
        },
      ]);
    });

    it("guarda el teléfono canonizado", async () => {
      mockRepo.findOne.mockResolvedValue(null);
      mockRepo.create.mockReturnValue(mockClient);
      mockRepo.save.mockResolvedValue(mockClient);

      await service.create("business-123", {
        name: "Ana",
        phone: "00573009998877",
      });

      expect(mockRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ phone: "+573009998877" })
      );
    });

    // El cotejo previo no separa dos altas simultáneas: eso lo hace el índice.
    it("traduce el choque del índice único a un 409 en castellano", async () => {
      mockRepo.findOne.mockResolvedValue(null);
      mockRepo.create.mockReturnValue(mockClient);
      mockRepo.save.mockRejectedValue({
        code: "23505",
        constraint: "uq_clients_telefono_por_negocio",
      });

      await expect(
        service.create("business-123", { name: "Ana", phone: "3009998877" })
      ).rejects.toThrow(ConflictException);
    });

    it("debería propagar errores del repositorio", async () => {
      mockRepo.save.mockRejectedValue(new Error("Database error"));

      await expect(service.create("business-123", {})).rejects.toThrow(
        "Database error"
      );
    });
  });

  describe("findByBusiness", () => {
    const pagination = {
      page: 1,
      limit: 20,
      offset: 0,
      sort: "name",
      order: "ASC" as const,
    };

    /** El listado se arma con query builder: mezcla LIKE con arrays de alias. */
    const mockListado = (filas: unknown[], total = filas.length) => {
      const donde = { orWhere: jest.fn().mockReturnThis() };
      const qb: Record<string, jest.Mock> = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn((arg) => {
          // Las condiciones de búsqueda llegan agrupadas en un Brackets.
          if (
            typeof arg === "object" &&
            arg !== null &&
            "whereFactory" in arg
          ) {
            (arg as { whereFactory: (q: unknown) => void }).whereFactory(donde);
          }
          return qb;
        }),
        orderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([filas, total]),
      };
      mockRepo.createQueryBuilder.mockReturnValue(qb as never);
      return { qb, donde };
    };

    /** Condiciones que acabó pidiendo el OR de búsqueda. */
    const condiciones = (donde: { orWhere: jest.Mock }) =>
      donde.orWhere.mock.calls.map(([sql]) => String(sql)).join(" | ");

    it("devuelve una página de clientes activos con meta", async () => {
      const { qb } = mockListado([mockClient], 1);

      const result = await service.findByBusiness(
        "business-123",
        undefined,
        pagination
      );

      expect(qb.where).toHaveBeenCalledWith("c.business_id = :businessId", {
        businessId: "business-123",
      });
      expect(qb.andWhere).toHaveBeenCalledWith("c.active = true");
      expect(qb.orderBy).toHaveBeenCalledWith("c.name", "ASC");
      expect(result.data).toEqual([mockClient]);
      expect(result.meta.total).toBe(1);
    });

    it("debería buscar clientes por nombre/email/teléfono (OR)", async () => {
      const { donde } = mockListado([mockClient], 1);

      const result = await service.findByBusiness(
        "business-123",
        "Juan",
        pagination
      );

      const sql = condiciones(donde);
      expect(sql).toContain("c.name");
      expect(sql).toContain("c.email");
      expect(sql).toContain("c.phone");
      expect(result.data).toEqual([mockClient]);
    });

    // La fusión rellena los alias justamente para que el teléfono y el correo
    // de la ficha absorbida sigan encontrando a la superviviente.
    it("busca también en los alias que deja una fusión", async () => {
      const { donde } = mockListado([mockClient]);

      await service.findByBusiness("business-123", "3015550001", pagination);

      const sql = condiciones(donde);
      expect(sql).toContain("alias_emails");
      expect(sql).toContain("alias_phones");
    });

    // `3101112233` es subcadena de `+573101112233`, pero no al revés: buscar con
    // el prefijo internacional —el que sale del móvil— perdía fichas.
    it("normaliza el teléfono buscado a todas sus variantes", async () => {
      const { donde } = mockListado([mockClient]);

      await service.findByBusiness(
        "+573101112233",
        "+573101112233",
        pagination
      );

      const buscados = donde.orWhere.mock.calls
        .map(([, params]) => params)
        .filter(Boolean)
        .flatMap((params) => Object.values(params as Record<string, string>));

      expect(buscados).toEqual(expect.arrayContaining(["+573101112233"]));
      expect(buscados).toEqual(expect.arrayContaining(["3101112233"]));
    });

    it("debería manejar caracteres especiales en búsqueda", async () => {
      const { donde } = mockListado([mockClient], 1);

      await service.findByBusiness("business-123", "Juan%", pagination);

      // El comodín llega escapado, no como patrón.
      const escapados = donde.orWhere.mock.calls
        .map(([, params]) => (params as { patron?: string })?.patron)
        .filter(Boolean);
      expect(escapados[0]).toContain("\%");
    });

    it("devuelve una página vacía si no hay clientes", async () => {
      mockListado([], 0);

      const result = await service.findByBusiness(
        "business-123",
        undefined,
        pagination
      );

      expect(result.data).toEqual([]);
      expect(result.meta.total).toBe(0);
    });
  });

  describe("findById", () => {
    it("debería retornar el cliente cuando existe", async () => {
      mockRepo.findOne.mockResolvedValue(mockClient);

      const result = await service.findById("client-123", "business-123");

      expect(mockRepo.findOne).toHaveBeenCalledWith({
        where: { id: "client-123", businessId: "business-123" },
      });
      expect(result).toEqual(mockClient);
    });

    it("debería lanzar NotFoundException cuando el cliente no existe", async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(
        service.findById("non-existent", "business-123")
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.findById("non-existent", "business-123")
      ).rejects.toThrow("Cliente no encontrado");
    });
  });

  describe("findByUserId", () => {
    it("debería retornar el cliente cuando existe", async () => {
      mockRepo.findOne.mockResolvedValue(mockClient);

      const result = await service.findByUserId("user-123", "business-123");

      expect(mockRepo.findOne).toHaveBeenCalledWith({
        where: { userId: "user-123", businessId: "business-123", active: true },
      });
      expect(result).toEqual(mockClient);
    });

    it("debería retornar null cuando el cliente no existe", async () => {
      mockRepo.findOne.mockResolvedValue(null);

      const result = await service.findByUserId("user-456", "business-123");

      expect(result).toBeNull();
    });
  });

  describe("findMineByUser", () => {
    it("debería buscar sin acotar a un negocio y quedarse con la más reciente", async () => {
      mockRepo.findOne.mockResolvedValue(mockClient);

      const result = await service.findMineByUser("user-123");

      expect(mockRepo.findOne).toHaveBeenCalledWith({
        where: { userId: "user-123", active: true },
        order: { createdAt: "DESC" },
      });
      expect(result).toEqual(mockClient);
    });
  });

  describe("findNamesByIds", () => {
    it("acota al negocio y devuelve solo id y nombre", async () => {
      mockRepo.find.mockResolvedValue([{ id: "c-1", name: "Ana" }] as never);

      const result = await service.findNamesByIds("business-123", [
        "c-1",
        "c-2",
      ]);

      expect(mockRepo.find).toHaveBeenCalledWith({
        where: { businessId: "business-123", id: In(["c-1", "c-2"]) },
        select: { id: true, name: true },
      });
      expect(result).toEqual([{ id: "c-1", name: "Ana" }]);
    });

    it("no consulta si no le piden ninguno", async () => {
      await expect(service.findNamesByIds("business-123", [])).resolves.toEqual(
        []
      );
      expect(mockRepo.find).not.toHaveBeenCalled();
    });
  });

  describe("findMineConNivel", () => {
    it("resuelve el nivel con los niveles por defecto si el negocio no configuró los suyos", async () => {
      mockRepo.findOne.mockResolvedValue(mockClient);

      const result = await service.findMineConNivel("user-123");

      // 100 puntos: alcanzado Plata, siguiente Oro.
      expect(result?.nivel?.label).toBe("Plata");
      expect(result?.siguienteNivel?.label).toBe("Oro");
      expect(mockConfig.leer).toHaveBeenCalledWith(
        "business-123",
        "fidelizacion"
      );
    });

    it("resuelve el nivel con la escala que el negocio guardó", async () => {
      mockRepo.findOne.mockResolvedValue(mockClient);
      mockConfig.leer.mockResolvedValue({
        niveles: [
          { min: 0, label: "Inicio", color: "verde" },
          { min: 50, label: "Habitual", color: "azul" },
        ],
      });

      const result = await service.findMineConNivel("user-123");

      expect(result?.nivel?.label).toBe("Habitual");
      expect(result?.siguienteNivel).toBeNull();
    });

    it("devuelve null si el usuario no tiene ficha", async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(service.findMineConNivel("user-456")).resolves.toBeNull();
      expect(mockConfig.leer).not.toHaveBeenCalled();
    });
  });

  describe("copiarDatosDeLaCuenta", () => {
    const fichaDe = (id: string, birthDate: string | null) =>
      ({
        ...mockClient,
        id,
        businessId: `negocio-${id}`,
        userId: "user-1",
        birthDate,
      }) as Client;

    // Cada ficha se escribe con `update`, que ya prueba sus propias reglas.
    let update: jest.SpyInstance;
    beforeEach(() => {
      update = jest.spyOn(service, "update").mockResolvedValue(mockClient);
    });

    it("copia nombre, teléfono y nacimiento a todas las fichas de la cuenta", async () => {
      mockRepo.find.mockResolvedValue([
        fichaDe("a", null),
        fichaDe("b", "1990-05-17"),
      ]);

      const copiadas = await service.copiarDatosDeLaCuenta("user-1", {
        name: "Ana",
        phone: "+573001112233",
        birthDate: "1990-05-17",
      });

      expect(copiadas).toBe(2);
      expect(mockRepo.find).toHaveBeenCalledWith({
        where: expect.objectContaining({ userId: "user-1", active: true }),
      });
      // La que cambia de fecha vuelve a poder recibir la felicitación del año.
      expect(update).toHaveBeenCalledWith(
        "a",
        "negocio-a",
        expect.objectContaining({
          name: "Ana",
          phone: "+573001112233",
          birthDate: "1990-05-17",
          birthdayGreetedYear: null,
        })
      );
      expect(update.mock.calls[1][2]).not.toHaveProperty("birthdayGreetedYear");
    });

    it("no borra el teléfono de la ficha si la cuenta no tiene", async () => {
      mockRepo.find.mockResolvedValue([fichaDe("a", null)]);

      await service.copiarDatosDeLaCuenta("user-1", {
        name: "Ana",
        phone: null,
        birthDate: null,
      });

      expect(update.mock.calls[0][2]).not.toHaveProperty("phone");
    });

    it("conserva el teléfono de la ficha si chocaría con otra del negocio", async () => {
      mockRepo.find.mockResolvedValue([fichaDe("a", null)]);
      update
        .mockReset()
        .mockRejectedValueOnce(new ConflictException("ya existe"))
        .mockResolvedValueOnce(mockClient);
      jest.spyOn(service["logger"], "warn").mockImplementation(() => undefined);

      await service.copiarDatosDeLaCuenta("user-1", {
        name: "Ana",
        phone: "+573001112233",
        birthDate: "1990-05-17",
      });

      expect(update).toHaveBeenLastCalledWith(
        "a",
        "negocio-a",
        expect.not.objectContaining({ phone: expect.anything() })
      );
    });
  });

  describe("updateMineByUser", () => {
    it("debería propagar los datos a todas las fichas del usuario", async () => {
      const fichaA = { ...mockClient, id: "c-a" } as any;
      const fichaB = { ...mockClient, id: "c-b" } as any;
      mockRepo.find.mockResolvedValue([fichaA, fichaB]);
      mockRepo.findOne.mockResolvedValue(fichaA);

      await service.updateMineByUser("user-123", {
        name: "Ana Nueva",
        phone: "+573001112233",
      });

      expect(mockRepo.save).toHaveBeenCalledWith([
        expect.objectContaining({ id: "c-a", name: "Ana Nueva" }),
        expect.objectContaining({ id: "c-b", name: "Ana Nueva" }),
      ]);
    });

    it("debería devolver null si el usuario no tiene ninguna ficha", async () => {
      mockRepo.find.mockResolvedValue([]);

      const result = await service.updateMineByUser("user-sin-ficha", {
        name: "Ana",
      });

      expect(result).toBeNull();
      expect(mockRepo.save).not.toHaveBeenCalled();
    });
  });

  describe("update", () => {
    it("debería actualizar el cliente correctamente", async () => {
      const updateData = {
        name: "Juan Pérez Actualizado",
        phone: "+573009876543",
      };

      const updatedClient = { ...mockClient, ...updateData } as any;

      mockRepo.findOne
        // La ficha que se va a tocar, para comprobar que no está suprimida.
        .mockResolvedValueOnce(updatedClient)
        // Ninguna otra ficha del negocio tiene ese teléfono.
        .mockResolvedValueOnce(null)
        .mockResolvedValue(updatedClient);
      mockRepo.update.mockResolvedValue({ affected: 1 } as any);

      const result = await service.update(
        "client-123",
        "business-123",
        updateData
      );

      expect(mockRepo.update).toHaveBeenCalledWith(
        { id: "client-123", businessId: "business-123" },
        updateData
      );
      expect(mockRepo.findOne).toHaveBeenCalled();
      expect(result.name).toBe("Juan Pérez Actualizado");
      expect(result.phone).toBe("+573009876543");
    });

    it("con la versión cargada avisa en vez de pisar lo que otra persona guardó", async () => {
      const cargada = new Date("2026-08-31T10:00:00.000Z");
      const enTransaccion = {
        findOne: jest.fn().mockResolvedValue({
          ...mockClient,
          updatedAt: new Date("2026-08-31T10:05:00.000Z"),
        }),
        update: jest.fn(),
      };
      (mockRepo as any).target = "Client";
      (mockRepo as any).manager = {
        transaction: (cb: (m: unknown) => unknown) =>
          cb({ getRepository: () => enTransaccion }),
      };
      mockRepo.findOne
        .mockResolvedValueOnce(mockClient as any)
        .mockResolvedValueOnce(null);

      await expect(
        service.update("client-123", "business-123", { name: "Otro" }, cargada)
      ).rejects.toThrow(ConflictException);
      expect(enTransaccion.update).not.toHaveBeenCalled();
    });

    it("no deja reescribir una ficha ya suprimida", async () => {
      mockRepo.findOne.mockResolvedValue({
        ...mockClient,
        anonymizedAt: new Date(),
      } as any);

      await expect(
        service.update("client-123", "business-123", { name: "Otro" })
      ).rejects.toThrow(ConflictException);
      expect(mockRepo.update).not.toHaveBeenCalled();
    });

    // Editar el teléfono era la otra vía por la que la misma persona acababa
    // con dos fichas: el alta cotejaba y la edición no.
    it("rechaza el teléfono que ya tiene otra ficha del negocio", async () => {
      mockRepo.findOne
        .mockResolvedValueOnce(mockClient as any)
        .mockResolvedValueOnce({ ...mockClient, id: "otra-ficha" } as any);

      await expect(
        service.update("client-123", "business-123", { phone: "3009998877" })
      ).rejects.toThrow(ConflictException);
      expect(mockRepo.update).not.toHaveBeenCalled();
    });

    it("guarda el teléfono canonizado y no lo que se tecleó", async () => {
      mockRepo.findOne
        .mockResolvedValueOnce(mockClient as any)
        .mockResolvedValueOnce(null)
        .mockResolvedValue(mockClient as any);
      mockRepo.update.mockResolvedValue({ affected: 1 } as any);

      await service.update("client-123", "business-123", {
        phone: "(300) 999 8877",
      });

      expect(mockRepo.update).toHaveBeenCalledWith(
        { id: "client-123", businessId: "business-123" },
        { phone: "+573009998877" }
      );
    });
  });

  describe("ficha configurable", () => {
    const CAMPO_ALERGIAS = "11111111-1111-4111-8111-111111111111";
    const CAMPO_PIEL = "22222222-2222-4222-8222-222222222222";

    /** Alergias (texto, obligatorio) y tipo de piel (opciones). */
    const definirCampos = () => {
      mockCamposRepo.find.mockResolvedValue([
        {
          id: CAMPO_ALERGIAS,
          etiqueta: "Alergias",
          tipo: TipoDeCampo.TEXTO,
          obligatorio: true,
          opciones: null,
        },
        {
          id: CAMPO_PIEL,
          etiqueta: "Tipo de piel",
          tipo: TipoDeCampo.OPCIONES,
          obligatorio: false,
          opciones: ["Grasa", "Seca", "Mixta"],
        },
      ] as any);
    };

    beforeEach(() => {
      definirCampos();
      mockRepo.findOne.mockResolvedValue(mockClient);
      mockRepo.update.mockResolvedValue({ affected: 1 } as any);
    });

    it("guarda una ficha que cuadra con los campos definidos", async () => {
      const ficha = { [CAMPO_ALERGIAS]: "Látex", [CAMPO_PIEL]: "Mixta" };

      await service.update("client-123", "business-123", { ficha });

      expect(mockRepo.update).toHaveBeenCalledWith(
        { id: "client-123", businessId: "business-123" },
        { ficha }
      );
    });

    it("rechaza una clave que el negocio no definió", async () => {
      await expect(
        service.update("client-123", "business-123", {
          ficha: { "33333333-3333-4333-8333-333333333333": "algo" },
        })
      ).rejects.toThrow(BadRequestException);
    });

    it("rechaza un valor que no cuadra con el tipo del campo", async () => {
      await expect(
        service.update("client-123", "business-123", {
          ficha: { [CAMPO_ALERGIAS]: 42 },
        })
      ).rejects.toThrow(BadRequestException);
    });

    it("rechaza una opción que no está en la lista", async () => {
      await expect(
        service.update("client-123", "business-123", {
          ficha: { [CAMPO_ALERGIAS]: "Ninguna", [CAMPO_PIEL]: "Escamosa" },
        })
      ).rejects.toThrow(BadRequestException);
    });

    it("exige los obligatorios cuando se envía ficha", async () => {
      await expect(
        service.update("client-123", "business-123", {
          ficha: { [CAMPO_PIEL]: "Seca" },
        })
      ).rejects.toThrow(BadRequestException);
    });

    it("no exige nada si no se envía ficha", async () => {
      await service.update("client-123", "business-123", { name: "Otro" });

      expect(mockRepo.update).toHaveBeenCalled();
    });
  });

  describe("addNoShow", () => {
    it("suma una falta a la ficha del negocio", async () => {
      mockRepo.increment.mockResolvedValue({ affected: 1 } as any);

      await service.addNoShow("client-123", "business-123");

      expect(mockRepo.increment).toHaveBeenCalledWith(
        { id: "client-123", businessId: "business-123" },
        "noShowCount",
        1
      );
    });
  });

  describe("anonymize", () => {
    it("vacía los datos personales y conserva la fila", async () => {
      mockRepo.findOne.mockResolvedValue(mockClient);
      mockRepo.update.mockResolvedValue({ affected: 1 } as any);

      await service.anonymize("client-123", "business-123");

      const [criterio, cambios] = mockRepo.update.mock.calls[0];
      expect(criterio).toEqual({
        id: "client-123",
        businessId: "business-123",
      });
      expect(cambios).toEqual(
        expect.objectContaining({
          email: null,
          phone: null,
          documento: null,
          notes: null,
          userId: null,
          active: false,
          anonymizedAt: expect.any(Date),
        })
      );
      // Con el nombre vacío la ficha sería imposible de reconocer en pantalla.
      expect(cambios.name).toBeTruthy();
    });

    it("rechaza un segundo intento sobre la misma ficha", async () => {
      mockRepo.findOne.mockResolvedValue({
        ...mockClient,
        anonymizedAt: new Date(),
      } as any);

      await expect(
        service.anonymize("client-123", "business-123")
      ).rejects.toThrow(ConflictException);
      expect(mockRepo.update).not.toHaveBeenCalled();
    });
  });

  describe("addLoyaltyPoints", () => {
    it("debería agregar puntos de lealtad correctamente", async () => {
      mockRepo.increment.mockResolvedValue({ affected: 1 } as any);

      await service.addLoyaltyPoints("client-123", "business-123", 50);

      expect(mockRepo.increment).toHaveBeenCalledWith(
        { id: "client-123", businessId: "business-123" },
        "loyaltyPoints",
        50
      );
    });

    it("debería manejar puntos negativos", async () => {
      mockRepo.increment.mockResolvedValue({ affected: 1 } as any);

      await service.addLoyaltyPoints("client-123", "business-123", -20);

      expect(mockRepo.increment).toHaveBeenCalledWith(
        { id: "client-123", businessId: "business-123" },
        "loyaltyPoints",
        -20
      );
    });

    it("usa el repositorio de la transacción cuando se le pasa un manager", async () => {
      // El incremento va por el manager de quien llama: acreditar puntos y
      // marcar el evento como procesado se confirman juntos.
      const incrementEnTx = jest.fn().mockResolvedValue({ affected: 1 });
      const manager = {
        getRepository: jest.fn().mockReturnValue({ increment: incrementEnTx }),
      } as any;

      await service.addLoyaltyPoints("client-123", "business-123", 50, manager);

      expect(incrementEnTx).toHaveBeenCalledWith(
        { id: "client-123", businessId: "business-123" },
        "loyaltyPoints",
        50
      );
      expect(mockRepo.increment).not.toHaveBeenCalled();
    });
  });

  // El descuento decide el importe de un cobro, asi que la condicion va dentro
  // del UPDATE: leer el saldo y escribirlo despues deja que dos canjes
  // simultaneos gasten el mismo.
  describe("redeemLoyaltyPoints", () => {
    /** Constructor de consulta que dice cuantas filas tocó el UPDATE. */
    function updateQueQueda(affected: number) {
      const qb: Record<string, jest.Mock> = {
        update: jest.fn(() => qb),
        set: jest.fn(() => qb),
        where: jest.fn(() => qb),
        andWhere: jest.fn(() => qb),
        execute: jest.fn().mockResolvedValue({ affected }),
      };
      mockRepo.createQueryBuilder = jest.fn(() => qb) as never;
      return qb;
    }

    it("descuenta y confirma cuando el saldo alcanza", async () => {
      const qb = updateQueQueda(1);

      const pudo = await service.redeemLoyaltyPoints(
        "client-123",
        "business-123",
        30
      );

      expect(pudo).toBe(true);
      expect(qb.andWhere).toHaveBeenCalledWith("loyalty_points >= :points", {
        points: 30,
      });
    });

    it("no descuenta nada y lo dice cuando el saldo no alcanza", async () => {
      updateQueQueda(0);

      const pudo = await service.redeemLoyaltyPoints(
        "client-123",
        "business-123",
        500
      );

      expect(pudo).toBe(false);
    });

    // Sus puntos ya están en la superviviente: canjearlos aquí los gastaría dos veces.
    it("no canjea en una ficha fusionada", async () => {
      const qb = updateQueQueda(0);

      await service.redeemLoyaltyPoints("client-456", "business-123", 10);

      expect(qb.andWhere).toHaveBeenCalledWith("merged_into_id IS NULL");
    });

    it("acota el UPDATE al negocio, no solo al cliente", async () => {
      const qb = updateQueQueda(1);

      await service.redeemLoyaltyPoints("client-123", "business-123", 10);

      expect(qb.andWhere).toHaveBeenCalledWith("business_id = :businessId", {
        businessId: "business-123",
      });
    });

    it("rechaza unos puntos que no son un entero positivo", async () => {
      updateQueQueda(1);

      await expect(
        service.redeemLoyaltyPoints("client-123", "business-123", 0)
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.redeemLoyaltyPoints("client-123", "business-123", 1.5)
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe("configuración", () => {
    it("debería ser instanciable correctamente", () => {
      expect(service).toBeInstanceOf(ClientsService);
    });

    it("debería tener los métodos necesarios", () => {
      expect(typeof service.create).toBe("function");
      expect(typeof service.findByBusiness).toBe("function");
      expect(typeof service.findById).toBe("function");
      expect(typeof service.findByUserId).toBe("function");
      expect(typeof service.update).toBe("function");
      expect(typeof service.addLoyaltyPoints).toBe("function");
      expect(typeof service.redeemLoyaltyPoints).toBe("function");
    });
  });

  describe("findByBusinessParaProfesional", () => {
    const PAGINA = {
      page: 1,
      limit: 20,
      offset: 0,
      sort: "name",
      order: "ASC" as const,
    };

    beforeEach(() => {
      mockProfessionals.findByUserId.mockResolvedValue({ id: "prof-1" });
      mockHttp.pedir.mockResolvedValue({
        clientIds: ["client-123"],
        truncado: false,
      });
    });

    // Desvincular la ficha de un profesional no le quita el rol.
    it("devuelve página vacía si la cuenta no es de ningún profesional", async () => {
      mockProfessionals.findByUserId.mockResolvedValue(null);

      const resultado = await service.findByBusinessParaProfesional(
        "business-123",
        "user-1",
        undefined,
        PAGINA
      );

      expect(resultado.data).toEqual([]);
      expect(resultado.meta.total).toBe(0);
      expect(mockHttp.pedir).not.toHaveBeenCalled();
    });

    it("no consulta la base si no ha atendido a nadie", async () => {
      mockHttp.pedir.mockResolvedValue({ clientIds: [], truncado: false });

      const resultado = await service.findByBusinessParaProfesional(
        "business-123",
        "user-1",
        undefined,
        PAGINA
      );

      expect(resultado.data).toEqual([]);
      expect(mockRepo.findAndCount).not.toHaveBeenCalled();
    });

    // Ni la cartera entera ni los datos personales.
    it("acota a los clientes atendidos y solo devuelve id y nombre", async () => {
      await service.findByBusinessParaProfesional(
        "business-123",
        "user-1",
        undefined,
        PAGINA
      );

      expect(mockRepo.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            businessId: "business-123",
            active: true,
            id: In(["client-123"]),
          },
          select: { id: true, name: true },
        })
      );
    });

    it("pregunta a booking por el profesional de esa cuenta", async () => {
      await service.findByBusinessParaProfesional(
        "business-123",
        "user-1",
        undefined,
        PAGINA
      );

      expect(mockProfessionals.findByUserId).toHaveBeenCalledWith(
        "user-1",
        "business-123"
      );
      expect(mockHttp.pedir).toHaveBeenCalledWith(
        "booking",
        expect.stringContaining(
          "/internal/appointments/professional/prof-1/client-ids"
        )
      );
    });

    // Buscar por teléfono o correo confirmaría que ese contacto es cliente del
    // negocio aunque el campo no se devuelva.
    it("busca solo por nombre, no por correo ni teléfono", async () => {
      await service.findByBusinessParaProfesional(
        "business-123",
        "user-1",
        "juan",
        PAGINA
      );

      const [opciones] = (mockRepo.findAndCount as jest.Mock).mock.calls[0];
      expect(opciones.where).toEqual(
        expect.objectContaining({ name: expect.anything() })
      );
      expect(opciones.where).not.toHaveProperty("email");
      expect(opciones.where).not.toHaveProperty("phone");
    });

    // Sin respuesta de booking no hay listado que servir.
    it("propaga el fallo si booking no responde", async () => {
      mockHttp.pedir.mockRejectedValue(new Error("booking caído"));

      await expect(
        service.findByBusinessParaProfesional(
          "business-123",
          "user-1",
          undefined,
          PAGINA
        )
      ).rejects.toThrow("booking caído");
      expect(mockRepo.findAndCount).not.toHaveBeenCalled();
    });

    // El listado admite ordenar por una columna que ya no se selecciona.
    it("admite ordenar por una columna que no devuelve", async () => {
      await service.findByBusinessParaProfesional(
        "business-123",
        "user-1",
        undefined,
        { ...PAGINA, sort: "createdAt" }
      );

      expect(mockRepo.findAndCount).toHaveBeenCalled();
    });
  });

  describe("fusionar", () => {
    /** Ficha con lo justo para fusionar, sobre el fixture del negocio. */
    const ficha = (extra: Partial<Client>): Client =>
      ({ ...mockClient, ...extra, generateId: () => {} }) as Client;

    const SUPERVIVIENTE = "client-123";
    const ABSORBIDO = "client-456";

    /** Deja las dos fichas que la fusión va a leer. */
    const conFichas = (
      superviviente: Partial<Client>,
      absorbido: Partial<Client>
    ) => {
      mockRepo.findOne.mockImplementation((opciones: any) => {
        const id = opciones?.where?.id;
        if (id === SUPERVIVIENTE)
          return Promise.resolve(
            ficha({ id: SUPERVIVIENTE, ...superviviente })
          );
        if (id === ABSORBIDO)
          return Promise.resolve(ficha({ id: ABSORBIDO, ...absorbido }));
        return Promise.resolve(null);
      });
      // La relectura bloqueada dentro de la transacción.
      mockRepo.find.mockImplementation(() =>
        Promise.resolve([
          ficha({ id: SUPERVIVIENTE, ...superviviente }),
          ficha({ id: ABSORBIDO, ...absorbido }),
        ])
      );
      mockRepo.save.mockImplementation((c: any) => Promise.resolve(c));
      mockRepo.update.mockResolvedValue({ affected: 1 } as never);
    };

    /** La ficha tal como quedó guardada. */
    const guardada = () => mockRepo.save.mock.calls[0][0] as Client;

    it("suma los puntos: son saldo del cliente, no de la ficha", async () => {
      conFichas({ loyaltyPoints: 100 }, { loyaltyPoints: 250 });

      await service.fusionar("business-123", SUPERVIVIENTE, ABSORBIDO);

      expect(guardada().loyaltyPoints).toBe(350);
    });

    // El contacto viejo tiene que seguir llevando a la ficha buena: si no, la
    // siguiente reserva por el telefono de siempre abre otro duplicado.
    it("hereda como alias el contacto de la absorbida", async () => {
      conFichas(
        { email: "ana@correo.co", phone: "+573001112233" },
        { email: "ana.trabajo@correo.co", phone: "+573009998877" }
      );

      await service.fusionar("business-123", SUPERVIVIENTE, ABSORBIDO);

      expect(guardada().aliasEmails).toContain("ana.trabajo@correo.co");
      expect(guardada().aliasPhones).toContain("+573009998877");
    });

    it("rellena lo que la superviviente tiene vacío", async () => {
      conFichas(
        { email: "", documento: "", birthDate: null },
        {
          email: "ana@correo.co",
          documento: "1020304050",
          birthDate: "1990-05-02",
        }
      );

      await service.fusionar("business-123", SUPERVIVIENTE, ABSORBIDO);

      expect(guardada()).toMatchObject({
        email: "ana@correo.co",
        documento: "1020304050",
        birthDate: "1990-05-02",
      });
    });

    // La alergia anotada en la ficha buena no la pisa un hueco de la otra.
    it("combina la ficha configurable sin pisar lo que ya había", async () => {
      conFichas(
        { ficha: { alergias: "Ninguna", piel: "" } },
        { ficha: { alergias: "Tinte", piel: "Mixta", formula: "6.0 + 20 vol" } }
      );

      await service.fusionar("business-123", SUPERVIVIENTE, ABSORBIDO);

      expect(guardada().ficha).toEqual({
        alergias: "Ninguna",
        piel: "Mixta",
        formula: "6.0 + 20 vol",
      });
    });

    // A solo con teléfono y B solo con correo: la superviviente se queda los
    // dos, y el índice único por negocio no admite el mismo contacto en dos
    // fichas ni un instante.
    it("vacía el contacto de la absorbida antes de guardar la superviviente", async () => {
      conFichas(
        { email: null, phone: "+573001112233" },
        { email: "ana@correo.co", phone: null }
      );
      const orden: string[] = [];
      mockRepo.update.mockImplementation(async () => {
        orden.push("absorbida");
        return { affected: 1 } as never;
      });
      mockRepo.save.mockImplementation(async (c: any) => {
        orden.push("superviviente");
        return c;
      });

      await service.fusionar("business-123", SUPERVIVIENTE, ABSORBIDO);

      expect(orden).toEqual(["absorbida", "superviviente"]);
      expect(mockRepo.update).toHaveBeenCalledWith(
        { id: ABSORBIDO, businessId: "business-123" },
        expect.objectContaining({ email: null, phone: null, loyaltyPoints: 0 })
      );
      expect(guardada()).toMatchObject({
        email: "ana@correo.co",
        phone: "+573001112233",
      });
    });

    it("bloquea las dos fichas antes de combinarlas", async () => {
      conFichas({}, {});

      await service.fusionar("business-123", SUPERVIVIENTE, ABSORBIDO);

      expect(mockRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({ lock: { mode: "pessimistic_write" } })
      );
    });

    // Entre la primera lectura y el bloqueo otra petición pudo fusionarla.
    it("revalida con las fichas bloqueadas", async () => {
      conFichas({}, {});
      mockRepo.find.mockResolvedValue([
        ficha({ id: SUPERVIVIENTE }),
        ficha({ id: ABSORBIDO, mergedIntoId: "otra" }),
      ]);

      await expect(
        service.fusionar("business-123", SUPERVIVIENTE, ABSORBIDO)
      ).rejects.toThrow("Esa ficha ya se fusionó con otra");
      expect(mockRepo.save).not.toHaveBeenCalled();
    });

    it("marca la absorbida y la retira de la cartera", async () => {
      conFichas({}, {});

      await service.fusionar("business-123", SUPERVIVIENTE, ABSORBIDO);

      expect(mockRepo.update).toHaveBeenCalledWith(
        { id: ABSORBIDO, businessId: "business-123" },
        expect.objectContaining({
          mergedIntoId: SUPERVIVIENTE,
          active: false,
        })
      );
    });

    // Lo que cuelga de la absorbida en los otros servicios lo reasigna cada uno
    // al consumir el evento.
    it("publica la fusión para que los demás reasignen lo suyo", async () => {
      conFichas({}, {});

      await service.fusionar("business-123", SUPERVIVIENTE, ABSORBIDO);

      expect(mockOutbox.enqueue).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          eventType: "core.client.merged",
          payload: {
            businessId: "business-123",
            supervivienteId: SUPERVIVIENTE,
            absorbidoId: ABSORBIDO,
          },
        })
      );
    });

    // Dos cuentas distintas pueden ser dos personas, y fusionarlas dejaria a
    // alguien viendo en su portal las citas de otro.
    it("rechaza fusionar fichas de dos cuentas distintas", async () => {
      conFichas({ userId: "user-1" }, { userId: "user-2" });

      await expect(
        service.fusionar("business-123", SUPERVIVIENTE, ABSORBIDO)
      ).rejects.toThrow("cuenta distinta");
      expect(mockRepo.save).not.toHaveBeenCalled();
    });

    it("admite fusionar cuando solo una tiene cuenta", async () => {
      conFichas({ userId: null }, { userId: "user-2" });

      await service.fusionar("business-123", SUPERVIVIENTE, ABSORBIDO);

      expect(guardada().userId).toBe("user-2");
    });

    it("no fusiona una ficha con los datos suprimidos", async () => {
      conFichas({}, { anonymizedAt: new Date() });

      await expect(
        service.fusionar("business-123", SUPERVIVIENTE, ABSORBIDO)
      ).rejects.toThrow(ConflictException);
    });

    it("no fusiona dos veces la misma ficha", async () => {
      conFichas({}, { mergedIntoId: "otra" });

      await expect(
        service.fusionar("business-123", SUPERVIVIENTE, ABSORBIDO)
      ).rejects.toThrow(ConflictException);
    });

    it("una ficha no se fusiona consigo misma", async () => {
      await expect(
        service.fusionar("business-123", SUPERVIVIENTE, SUPERVIVIENTE)
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe("resolverFichaDeReserva", () => {
    const NEGOCIO = "business-123";
    const ATACANTE = "user-atacante";
    const CORREO_VICTIMA = "victima@example.com";
    const CORREO_ATACANTE = "atacante@example.com";
    const TELEFONO_VICTIMA = "+573001234567";

    let tabla: Partial<Client>[];

    /** Casa el valor de un `where`, venga suelto o dentro de un `In(...)`. */
    const casa = (condicion: unknown, valor: unknown): boolean =>
      condicion instanceof Object && "value" in (condicion as object)
        ? ((condicion as { value: unknown[] }).value as unknown[]).includes(
            valor
          )
        : condicion === valor;

    beforeEach(() => {
      tabla = [];
      mockRepo.findOne.mockImplementation((({ where }: any) => {
        const condiciones = Array.isArray(where) ? where : [where];
        return Promise.resolve(
          tabla.find((fila) =>
            condiciones.some((cond: any) =>
              Object.entries(cond).every(([campo, valor]) =>
                casa(valor, (fila as any)[campo])
              )
            )
          ) ?? null
        );
      }) as any);
      mockRepo.create.mockImplementation(((d: any) => d) as any);
      mockRepo.save.mockImplementation(((c: any) =>
        Promise.resolve({ ...c, id: c.id ?? "ficha-nueva" })) as any);
    });

    const fichaSinDuenno = () => {
      tabla.push({
        ...mockClient,
        id: "ficha-victima",
        userId: null,
        email: CORREO_VICTIMA,
        phone: TELEFONO_VICTIMA,
      });
    };

    // Bastaba con saberse el correo ajeno para heredar la ficha de esa persona
    // y, con ella, su historial, sus facturas y el poder sobre sus citas.
    it("no se queda con la ficha ajena cuyo correo escribe quien reserva", async () => {
      fichaSinDuenno();

      // Ni se la queda ni puede duplicar su contacto, que el indice unico
      // reserva para una sola ficha: se queda sin reservar, y la ajena intacta.
      await expect(
        service.resolverFichaDeReserva({
          businessId: NEGOCIO,
          name: "Atacante",
          email: CORREO_VICTIMA,
          userId: ATACANTE,
          userEmail: CORREO_ATACANTE,
        })
      ).rejects.toBeInstanceOf(ConflictException);

      expect(tabla[0].userId).toBeNull();
    });

    it("tampoco se queda con ella por el teléfono", async () => {
      fichaSinDuenno();

      await expect(
        service.resolverFichaDeReserva({
          businessId: NEGOCIO,
          name: "Atacante",
          phone: TELEFONO_VICTIMA,
          userId: ATACANTE,
          userEmail: CORREO_ATACANTE,
        })
      ).rejects.toBeInstanceOf(ConflictException);

      expect(tabla[0].userId).toBeNull();
    });

    it("liga la ficha que lleva el correo que el token acredita", async () => {
      fichaSinDuenno();
      tabla[0].email = CORREO_ATACANTE;

      const ficha = await service.resolverFichaDeReserva({
        businessId: NEGOCIO,
        name: "Quien reserva",
        userId: ATACANTE,
        userEmail: CORREO_ATACANTE,
      });

      expect(ficha.id).toBe("ficha-victima");
      expect(ficha.userId).toBe(ATACANTE);
    });

    it("devuelve la suya sin tocar el vínculo si ya la tiene", async () => {
      tabla.push({ ...mockClient, id: "ficha-propia", userId: ATACANTE });

      const ficha = await service.resolverFichaDeReserva({
        businessId: NEGOCIO,
        name: "Quien reserva",
        email: CORREO_VICTIMA,
        userId: ATACANTE,
        userEmail: CORREO_ATACANTE,
      });

      expect(ficha.id).toBe("ficha-propia");
      expect(mockRepo.save).not.toHaveBeenCalled();
    });

    // La reserva de invitado sigue deduplicando por contacto: es lo que evita
    // una ficha nueva cada vez que la misma persona reserva sin cuenta.
    it("el invitado reutiliza la ficha que coincide por contacto", async () => {
      fichaSinDuenno();

      const ficha = await service.resolverFichaDeReserva({
        businessId: NEGOCIO,
        name: "Victima",
        email: CORREO_VICTIMA,
      });

      expect(ficha.id).toBe("ficha-victima");
      expect(ficha.userId).toBeNull();
    });

    it("la ficha nueva de una cuenta nace con su fecha de nacimiento", async () => {
      mockHttp.pedirONulo.mockResolvedValue({ birthDate: "1990-05-17" });

      const ficha = await service.resolverFichaDeReserva({
        businessId: NEGOCIO,
        name: "Quien reserva",
        userId: ATACANTE,
        userEmail: CORREO_ATACANTE,
      });

      expect(mockHttp.pedirONulo).toHaveBeenCalledWith(
        "auth",
        `/internal/users/${ATACANTE}/contacto`
      );
      expect(ficha.birthDate).toBe("1990-05-17");
    });

    it("completa la fecha de la ficha que ya tenía y no la tenía", async () => {
      tabla.push({
        ...mockClient,
        id: "ficha-propia",
        userId: ATACANTE,
        birthDate: null,
      });
      mockHttp.pedirONulo.mockResolvedValue({ birthDate: "1990-05-17" });

      const ficha = await service.resolverFichaDeReserva({
        businessId: NEGOCIO,
        name: "Quien reserva",
        userId: ATACANTE,
        userEmail: CORREO_ATACANTE,
      });

      expect(ficha.birthDate).toBe("1990-05-17");
    });

    it("no pregunta a auth por la fecha del invitado", async () => {
      await service.resolverFichaDeReserva({
        businessId: NEGOCIO,
        name: "Invitado",
        email: "invitado@example.com",
      });

      expect(mockHttp.pedirONulo).not.toHaveBeenCalled();
    });

    it("publica el alta de la ficha que crea", async () => {
      await service.resolverFichaDeReserva({
        businessId: NEGOCIO,
        name: "Nueva",
        email: "nueva@example.com",
      });

      expect(mockOutbox.enqueue).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ eventType: "core.client.created" })
      );
    });

    // El mostrador puede saber de quién es la ficha que estorba; quien reserva
    // solo debe saber que ese contacto no le sirve.
    it("no delata al titular cuando el contacto ya está cogido", async () => {
      fichaSinDuenno();

      await expect(
        service.resolverFichaDeReserva({
          businessId: NEGOCIO,
          name: "Atacante",
          email: CORREO_VICTIMA,
          userId: ATACANTE,
          userEmail: CORREO_ATACANTE,
        })
      ).rejects.toThrow("Ese correo o teléfono ya está registrado");
    });
  });
});

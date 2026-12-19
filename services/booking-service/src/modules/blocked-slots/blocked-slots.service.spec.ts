import { Test } from "@nestjs/testing";
import { getDataSourceToken, getRepositoryToken } from "@nestjs/typeorm";
import { Between, Repository } from "typeorm";
import { BlockedSlotsService } from "./blocked-slots.service";
import { BlockedSlot } from "../../entities/blocked-slot.entity";
import { Appointment } from "../../entities/appointment.entity";
import { ZonaDelNegocioService } from "@beautyspot/nest-common";
import { RepeticionDeBloqueo } from "@beautyspot/shared-types";
import { fechaDeHoyEn } from "@beautyspot/shared-utils";
import { BadRequestException, NotFoundException } from "@nestjs/common";

const ZONA = "America/Bogota";

/** Fecha a esos días del día del negocio, que es contra el que compara el servicio. */
function dentroDeDias(dias: number): string {
  const d = new Date(`${fechaDeHoyEn(ZONA)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

describe("BlockedSlotsService", () => {
  let service: BlockedSlotsService;
  let mockRepo: jest.Mocked<Repository<BlockedSlot>>;
  let mockApptRepo: jest.Mocked<Repository<Appointment>>;
  /** Candados de agenda pedidos en la transacción. */
  let candados: jest.Mock;

  const mockBlockedSlot: BlockedSlot = {
    id: "block-123",
    businessId: "business-123",
    professionalId: "prof-123",
    date: "2024-01-15",
    startTime: "14:00",
    endTime: "15:00",
    reason: "Almuerzo",
    createdAt: new Date(),
    updatedAt: new Date(),
    generateId: () => {},
  } as any;

  const mockPastBlockedSlot: BlockedSlot = {
    id: "block-456",
    businessId: "business-123",
    professionalId: "prof-123",
    date: "2024-01-01",
    startTime: "14:00",
    endTime: "15:00",
    reason: "Vacaciones",
    createdAt: new Date(),
    updatedAt: new Date(),
    generateId: () => {},
  } as any;

  beforeEach(async () => {
    mockRepo = {
      create: jest.fn(),
      save: jest.fn(),
      find: jest.fn(),
      findOne: jest.fn(),
      delete: jest.fn(),
    } as any;

    // Sin citas encima: cada test que necesite un choque las pone.
    mockApptRepo = { find: jest.fn().mockResolvedValue([]) } as any;
    candados = jest.fn().mockResolvedValue([]);

    const module = await Test.createTestingModule({
      providers: [
        BlockedSlotsService,
        {
          provide: getRepositoryToken(BlockedSlot),
          useValue: mockRepo,
        },
        {
          // La transacción del alta: las citas se leen y los bloqueos se
          // guardan con su manager, después de tomar la agenda.
          provide: getDataSourceToken(),
          useValue: {
            transaction: async (cb: (m: unknown) => unknown) =>
              cb({
                query: candados,
                find: (_entidad: unknown, opciones: unknown) =>
                  mockApptRepo.find(opciones as never),
                getRepository: () => mockRepo,
              }),
          },
        },
        {
          provide: ZonaDelNegocioService,
          useValue: { de: jest.fn().mockResolvedValue(ZONA) },
        },
      ],
    }).compile();

    service = module.get<BlockedSlotsService>(BlockedSlotsService);
  });

  describe("findByProfessional", () => {
    it("debería retornar blocked slots futuros por defecto", async () => {
      mockRepo.find.mockResolvedValue([mockBlockedSlot]);

      const result = await service.findByProfessional(
        "business-123",
        "prof-123"
      );

      expect(mockRepo.find).toHaveBeenCalledWith({
        where: expect.objectContaining({
          businessId: "business-123",
          professionalId: "prof-123",
          date: expect.any(Object),
        }),
        order: { date: "ASC", startTime: "ASC" },
      });
      expect(result).toEqual([mockBlockedSlot]);
    });

    it("debería retornar todos los blocked slots cuando futureOnly es false", async () => {
      mockRepo.find.mockResolvedValue([mockBlockedSlot, mockPastBlockedSlot]);

      const result = await service.findByProfessional(
        "business-123",
        "prof-123",
        false
      );

      expect(mockRepo.find).toHaveBeenCalledWith({
        where: {
          businessId: "business-123",
          professionalId: "prof-123",
        },
        order: { date: "ASC", startTime: "ASC" },
      });
      expect(result).toHaveLength(2);
    });

    it("debería retornar array vacío si no hay blocked slots", async () => {
      mockRepo.find.mockResolvedValue([]);

      const result = await service.findByProfessional(
        "business-123",
        "prof-123"
      );

      expect(result).toEqual([]);
      expect(mockRepo.find).toHaveBeenCalled();
    });
  });

  describe("findByDate", () => {
    it("trae los del equipo entero ese dia, ordenados por hora", async () => {
      mockRepo.find.mockResolvedValue([mockBlockedSlot]);

      const result = await service.findByDate("business-123", "2026-08-20");

      expect(mockRepo.find).toHaveBeenCalledWith({
        where: { businessId: "business-123", date: "2026-08-20" },
        order: { date: "ASC", startTime: "ASC" },
      });
      expect(result).toEqual([mockBlockedSlot]);
    });

    // La vista semana los pide de siete en siete; sin ellos, la tarde de quien
    // esta de vacaciones se veia libre.
    it("trae el rango entero cuando se le pide hasta donde", async () => {
      mockRepo.find.mockResolvedValue([mockBlockedSlot]);

      await service.findByDate("business-123", "2026-08-24", "2026-08-30");

      expect(mockRepo.find).toHaveBeenCalledWith({
        where: {
          businessId: "business-123",
          date: Between("2026-08-24", "2026-08-30"),
        },
        order: { date: "ASC", startTime: "ASC" },
      });
    });

    it("un rango que no avanza se resuelve como un solo dia", async () => {
      mockRepo.find.mockResolvedValue([]);

      await service.findByDate("business-123", "2026-08-24", "2026-08-24");

      const [{ where }] = (mockRepo.find as jest.Mock).mock.calls[0];
      expect(where.date).toBe("2026-08-24");
    });

    it("no acota por profesional: la vista dia los pinta todos", async () => {
      mockRepo.find.mockResolvedValue([]);

      await service.findByDate("business-123", "2026-08-20");

      const [{ where }] = mockRepo.find.mock.calls[0] as [
        { where: Record<string, unknown> },
      ];
      expect(where.professionalId).toBeUndefined();
    });
  });

  describe("create", () => {
    const MANANA = dentroDeDias(1);

    it("debería crear un blocked slot exitosamente", async () => {
      const data = {
        date: MANANA,
        startTime: "12:00",
        endTime: "13:00",
        reason: "Cita médica",
      };

      mockRepo.create.mockReturnValue(mockBlockedSlot);
      mockRepo.save.mockResolvedValue([mockBlockedSlot] as never);

      const result = await service.create("business-123", "prof-123", data);

      expect(mockRepo.create).toHaveBeenCalledWith({
        ...data,
        businessId: "business-123",
        professionalId: "prof-123",
        // Un bloqueo suelto no pertenece a ninguna serie.
        serieId: null,
      });
      expect(mockRepo.save).toHaveBeenCalledWith([mockBlockedSlot]);
      expect(result).toEqual([mockBlockedSlot]);
    });

    it("debería crear blocked slot sin razón opcional", async () => {
      const data = {
        date: MANANA,
        startTime: "12:00",
        endTime: "13:00",
      };

      mockRepo.create.mockReturnValue(mockBlockedSlot);
      mockRepo.save.mockResolvedValue([mockBlockedSlot] as never);

      const result = await service.create("business-123", "prof-123", data);

      expect(mockRepo.create).toHaveBeenCalledWith({
        ...data,
        businessId: "business-123",
        professionalId: "prof-123",
        serieId: null,
      });
      expect(result).toEqual([mockBlockedSlot]);
    });

    it("rechaza un bloqueo que termina antes de empezar", async () => {
      await expect(
        service.create("business-123", "prof-123", {
          date: MANANA,
          startTime: "15:00",
          endTime: "12:00",
        })
      ).rejects.toThrow(BadRequestException);
      expect(mockRepo.save).not.toHaveBeenCalled();
    });

    it.each(["9:0", "25:00", "abc"])("rechaza la hora %s", async (hora) => {
      await expect(
        service.create("business-123", "prof-123", {
          date: MANANA,
          startTime: hora,
          endTime: "18:00",
        })
      ).rejects.toThrow(BadRequestException);
    });

    it("rechaza bloquear un dia que ya paso", async () => {
      await expect(
        service.create("business-123", "prof-123", {
          date: dentroDeDias(-1),
          startTime: "12:00",
          endTime: "13:00",
        })
      ).rejects.toThrow(BadRequestException);
    });

    // Un bloqueo encima de una cita viva la deja huérfana: sigue agendada en una
    // franja que la agenda ya da por cerrada.
    // BS-154: sin la agenda tomada, una reserva podía entrar entre la
    // comprobación de citas y el guardado del bloqueo.
    it("toma la agenda del profesional antes de mirar sus citas", async () => {
      mockRepo.create.mockImplementation((b: any) => b);
      mockRepo.save.mockImplementation(async (b: any) => b);

      await service.create("business-123", "prof-123", {
        date: dentroDeDias(3),
        startTime: "14:00",
        endTime: "15:00",
      });

      expect(candados).toHaveBeenCalledWith(
        expect.stringContaining("pg_advisory_xact_lock"),
        ["agenda:business-123:prof-123"]
      );
      expect(candados.mock.invocationCallOrder[0]).toBeLessThan(
        mockApptRepo.find.mock.invocationCallOrder[0]
      );
    });

    it("avisa si la franja tiene citas vivas encima", async () => {
      mockApptRepo.find.mockResolvedValue([
        { date: MANANA, startTime: "12:30", endTime: "13:30" },
      ] as never);

      await expect(
        service.create("business-123", "prof-123", {
          date: MANANA,
          startTime: "12:00",
          endTime: "13:00",
        })
      ).rejects.toThrow(/cita/i);
      expect(mockRepo.save).not.toHaveBeenCalled();
    });

    it("deja bloquear si las citas del dia no tocan la franja", async () => {
      mockApptRepo.find.mockResolvedValue([
        { date: MANANA, startTime: "09:00", endTime: "10:00" },
      ] as never);
      mockRepo.create.mockReturnValue(mockBlockedSlot);
      mockRepo.save.mockResolvedValue(mockBlockedSlot);

      await expect(
        service.create("business-123", "prof-123", {
          date: MANANA,
          startTime: "12:00",
          endTime: "13:00",
        })
      ).resolves.toBeDefined();
    });

    it("debería propagar errores del repositorio", async () => {
      const data = {
        date: MANANA,
        startTime: "12:00",
        endTime: "13:00",
      };

      mockRepo.create.mockReturnValue(mockBlockedSlot);
      mockRepo.save.mockRejectedValue(new Error("Database error"));

      await expect(
        service.create("business-123", "prof-123", data)
      ).rejects.toThrow("Database error");
    });
  });

  describe("create repetido", () => {
    const MANANA = dentroDeDias(1);
    const franja = { startTime: "12:00", endTime: "13:00" };

    beforeEach(() => {
      mockRepo.create.mockImplementation((v) => v as never);
      mockRepo.save.mockImplementation((v) => Promise.resolve(v) as never);
    });

    it("materializa un bloqueo por cada dia del rango diario", async () => {
      const result = await service.create("business-123", "prof-123", {
        date: MANANA,
        ...franja,
        repeticion: RepeticionDeBloqueo.DIARIA,
        repetirHasta: dentroDeDias(3),
      });

      expect(result).toHaveLength(3);
      expect(result.map((b) => b.date)).toEqual([
        MANANA,
        dentroDeDias(2),
        dentroDeDias(3),
      ]);
    });

    it("la repeticion semanal salta de siete en siete", async () => {
      const result = await service.create("business-123", "prof-123", {
        date: MANANA,
        ...franja,
        repeticion: RepeticionDeBloqueo.SEMANAL,
        repetirHasta: dentroDeDias(15),
      });

      expect(result.map((b) => b.date)).toEqual([
        MANANA,
        dentroDeDias(8),
        dentroDeDias(15),
      ]);
    });

    it("agrupa la serie bajo un mismo identificador", async () => {
      const result = await service.create("business-123", "prof-123", {
        date: MANANA,
        ...franja,
        repeticion: RepeticionDeBloqueo.DIARIA,
        repetirHasta: dentroDeDias(2),
      });

      const series = new Set(result.map((b) => b.serieId));
      expect(series.size).toBe(1);
      expect([...series][0]).toEqual(expect.any(String));
    });

    it("exige saber hasta cuando se repite", async () => {
      await expect(
        service.create("business-123", "prof-123", {
          date: MANANA,
          ...franja,
          repeticion: RepeticionDeBloqueo.DIARIA,
        })
      ).rejects.toThrow(BadRequestException);
    });

    it("rechaza una repeticion que termina antes de empezar", async () => {
      await expect(
        service.create("business-123", "prof-123", {
          date: dentroDeDias(5),
          ...franja,
          repeticion: RepeticionDeBloqueo.DIARIA,
          repetirHasta: dentroDeDias(2),
        })
      ).rejects.toThrow(BadRequestException);
    });

    it("pregunta por las citas de la serie entera de una vez", async () => {
      mockApptRepo.find.mockResolvedValue([] as never);
      mockRepo.create.mockReturnValue(mockBlockedSlot);
      mockRepo.save.mockResolvedValue([mockBlockedSlot] as never);

      await service.create("business-123", "prof-123", {
        date: MANANA,
        ...franja,
        repeticion: RepeticionDeBloqueo.DIARIA,
        repetirHasta: dentroDeDias(30),
      });

      // Una consulta, no una por dia bloqueado.
      expect(mockApptRepo.find).toHaveBeenCalledTimes(1);
    });

    it("rechaza una serie mas larga de lo que se admite", async () => {
      await expect(
        service.create("business-123", "prof-123", {
          date: MANANA,
          ...franja,
          repeticion: RepeticionDeBloqueo.DIARIA,
          repetirHasta: dentroDeDias(400),
        })
      ).rejects.toThrow(BadRequestException);
    });

    // Media serie puesta deja al profesional con huecos que cree bloqueados.
    it("no guarda nada si un solo dia choca con una cita", async () => {
      // Las citas de toda la serie llegan de una consulta, con su fecha.
      mockApptRepo.find.mockResolvedValue([
        {
          date: dentroDeDias(2),
          startTime: "12:30",
          endTime: "13:30",
          ocupadoHasta: null,
        },
      ] as never);

      await expect(
        service.create("business-123", "prof-123", {
          date: MANANA,
          ...franja,
          repeticion: RepeticionDeBloqueo.DIARIA,
          repetirHasta: dentroDeDias(3),
        })
      ).rejects.toThrow(dentroDeDias(2));

      expect(mockRepo.save).not.toHaveBeenCalled();
    });
  });

  describe("removeSerie", () => {
    it("levanta todos los bloqueos de la serie", async () => {
      mockRepo.findOne.mockResolvedValue({
        ...mockBlockedSlot,
        serieId: "serie-1",
      } as never);
      mockRepo.delete.mockResolvedValue({ affected: 5 } as never);

      const eliminados = await service.removeSerie("block-123", "business-123");

      expect(mockRepo.delete).toHaveBeenCalledWith({
        businessId: "business-123",
        serieId: "serie-1",
      });
      expect(eliminados).toBe(5);
    });

    it("borra solo el bloqueo cuando no pertenece a ninguna serie", async () => {
      mockRepo.findOne.mockResolvedValue({
        ...mockBlockedSlot,
        serieId: null,
      } as never);
      mockRepo.delete.mockResolvedValue({ affected: 1 } as never);

      const eliminados = await service.removeSerie("block-123", "business-123");

      expect(mockRepo.delete).toHaveBeenCalledWith({
        id: "block-123",
        businessId: "business-123",
      });
      expect(eliminados).toBe(1);
    });

    it("lanza 404 si el bloqueo no existe", async () => {
      mockRepo.findOne.mockResolvedValue(null);

      await expect(
        service.removeSerie("no-existe", "business-123")
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe("remove", () => {
    it("debería eliminar un blocked slot exitosamente", async () => {
      mockRepo.delete.mockResolvedValue({ affected: 1 } as any);

      await service.remove("block-123", "business-123");

      expect(mockRepo.delete).toHaveBeenCalledWith({
        id: "block-123",
        businessId: "business-123",
      });
    });

    it("debería lanzar NotFoundException si el blocked slot no existe", async () => {
      mockRepo.delete.mockResolvedValue({ affected: 0 } as any);

      await expect(
        service.remove("non-existent", "business-123")
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.remove("non-existent", "business-123")
      ).rejects.toThrow("Bloqueo no encontrado");
    });

    it("debería propagar errores del repositorio", async () => {
      mockRepo.delete.mockRejectedValue(new Error("Database error"));

      await expect(service.remove("block-123", "business-123")).rejects.toThrow(
        "Database error"
      );
    });
  });
});

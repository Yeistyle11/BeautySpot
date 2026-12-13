import {
  paginate,
  paginarQueryBuilder,
  PaginateParams,
} from "./pagination.helper";
import { Repository } from "typeorm";

describe("Pagination Helper", () => {
  let mockRepository: jest.Mocked<Repository<any>>;

  beforeEach(() => {
    mockRepository = {
      findAndCount: jest.fn(),
      metadata: { primaryColumns: [{ propertyName: "id" }] },
    } as any;
  });

  describe("paginate", () => {
    const mockParams: PaginateParams = {
      page: 1,
      limit: 10,
      offset: 0,
      sort: "createdAt",
      order: "DESC",
    };

    const mockData = [
      { id: "1", name: "Item 1" },
      { id: "2", name: "Item 2" },
    ];

    it("debería retornar datos paginados correctamente", async () => {
      mockRepository.findAndCount.mockResolvedValue([mockData, 2]);

      const result = await paginate(mockRepository, mockParams);

      expect(result).toEqual({
        data: mockData,
        meta: {
          page: 1,
          limit: 10,
          total: 2,
          totalPages: 1,
          hasNext: false,
          hasPrev: false,
        },
      });
    });

    it("debería calcular totalPages correctamente", async () => {
      mockRepository.findAndCount.mockResolvedValue([mockData, 25]);

      const result = await paginate(mockRepository, mockParams);

      expect(result.meta.totalPages).toBe(3);
    });

    it("debería identificar hasNext correctamente", async () => {
      mockRepository.findAndCount.mockResolvedValue([mockData, 25]);

      const result = await paginate(mockRepository, mockParams);

      expect(result.meta.hasNext).toBe(true);
    });

    it("debería identificar hasPrev correctamente en página 1", async () => {
      mockRepository.findAndCount.mockResolvedValue([mockData, 2]);

      const result = await paginate(mockRepository, mockParams);

      expect(result.meta.hasPrev).toBe(false);
    });

    it("debería identificar hasPrev correctamente en página > 1", async () => {
      mockRepository.findAndCount.mockResolvedValue([mockData, 20]);
      const params = { ...mockParams, page: 2, offset: 10 };

      const result = await paginate(mockRepository, params);

      expect(result.meta.hasPrev).toBe(true);
    });

    it("debería pasar parámetros findAndCount correctamente", async () => {
      mockRepository.findAndCount.mockResolvedValue([mockData, 2]);
      const findOptions = { where: { active: true } };

      await paginate(mockRepository, mockParams, findOptions);

      expect(mockRepository.findAndCount).toHaveBeenCalledWith({
        ...findOptions,
        skip: 0,
        take: 10,
        order: { createdAt: "DESC", id: "ASC" },
      });
    });

    it("debería usar sort personalizado", async () => {
      mockRepository.findAndCount.mockResolvedValue([mockData, 2]);
      const params = { ...mockParams, sort: "name" };

      await paginate(mockRepository, params);

      expect(mockRepository.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          order: { name: "DESC", id: "ASC" },
        })
      );
    });

    it("debería usar order personalizado", async () => {
      mockRepository.findAndCount.mockResolvedValue([mockData, 2]);
      const params = { ...mockParams, order: "ASC" as const };

      await paginate(mockRepository, params);

      expect(mockRepository.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          order: { createdAt: "ASC", id: "ASC" },
        })
      );
    });

    it("respeta un order explícito de findOptions (multi-campo) sobre el sort", async () => {
      // Un order explícito (p. ej. date DESC + startTime ASC) manda sobre el
      // sort de params.
      mockRepository.findAndCount.mockResolvedValue([mockData, 2]);

      await paginate(mockRepository, mockParams, {
        where: { active: true },
        order: { date: "DESC", startTime: "ASC" },
      });

      expect(mockRepository.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { active: true },
          order: { date: "DESC", startTime: "ASC", id: "ASC" },
        })
      );
    });

    it("debería manejar resultados vacíos", async () => {
      mockRepository.findAndCount.mockResolvedValue([[], 0]);

      const result = await paginate(mockRepository, mockParams);

      expect(result.data).toEqual([]);
      expect(result.meta.total).toBe(0);
      expect(result.meta.totalPages).toBe(0);
      expect(result.meta.hasNext).toBe(false);
      expect(result.meta.hasPrev).toBe(false);
    });

    it("debería manejar offset personalizado", async () => {
      mockRepository.findAndCount.mockResolvedValue([mockData, 30]);
      const params = { ...mockParams, page: 3, offset: 20 };

      await paginate(mockRepository, params);

      expect(mockRepository.findAndCount).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 20,
        })
      );
    });

    it("debería mantener datos adicionales en findOptions", async () => {
      mockRepository.findAndCount.mockResolvedValue([mockData, 2]);
      const findOptions = {
        where: { active: true },
        relations: ["category"],
      };

      await paginate(mockRepository, mockParams, findOptions);

      expect(mockRepository.findAndCount).toHaveBeenCalledWith({
        where: { active: true },
        relations: ["category"],
        skip: 0,
        take: 10,
        order: { createdAt: "DESC", id: "ASC" },
      });
    });

    it("debería manejar totalPages con límite exacto", async () => {
      mockRepository.findAndCount.mockResolvedValue([mockData, 20]);

      const result = await paginate(mockRepository, mockParams);

      expect(result.meta.totalPages).toBe(2);
      expect(result.meta.hasNext).toBe(true);
    });

    it("debería manejar última página", async () => {
      mockRepository.findAndCount.mockResolvedValue([mockData, 20]);
      const params = { ...mockParams, page: 2, offset: 10 };

      const result = await paginate(mockRepository, params);

      expect(result.meta.hasNext).toBe(false);
      expect(result.meta.hasPrev).toBe(true);
    });
  });

  describe("desempate", () => {
    // Entre empates Postgres no garantiza el orden de una página a otra.
    it("añade el id al final de un orden de un solo campo", async () => {
      mockRepository.findAndCount.mockResolvedValue([[], 0]);

      await paginate(mockRepository, {
        page: 1,
        limit: 10,
        offset: 0,
        sort: "name",
        order: "ASC",
      });

      const orden = mockRepository.findAndCount.mock.calls[0][0]!.order;
      expect(Object.entries(orden as object)).toEqual([
        ["name", "ASC"],
        ["id", "ASC"],
      ]);
    });

    it("no lo duplica si el orden ya lo incluye", async () => {
      mockRepository.findAndCount.mockResolvedValue([[], 0]);

      await paginate(
        mockRepository,
        { page: 1, limit: 10, offset: 0, sort: "name", order: "ASC" },
        { order: { id: "DESC" } }
      );

      expect(mockRepository.findAndCount.mock.calls[0][0]!.order).toEqual({
        id: "DESC",
      });
    });
  });

  describe("paginarQueryBuilder", () => {
    const params: PaginateParams = {
      page: 2,
      limit: 10,
      offset: 10,
      sort: "createdAt",
      order: "DESC",
    };

    const datos = [{ id: "1" }, { id: "2" }];

    /** Query builder de mentira que encadena y devuelve lo que se le diga. */
    function queryBuilder(
      total: number,
      orderBys: Record<string, string> = {}
    ) {
      const qb = {
        expressionMap: {
          mainAlias: {
            name: "c",
            hasMetadata: true,
            metadata: { primaryColumns: [{ propertyName: "id" }] },
          },
          orderBys,
        },
        skip: jest.fn(),
        take: jest.fn(),
        addOrderBy: jest.fn(),
        getManyAndCount: jest.fn().mockResolvedValue([datos, total]),
      };
      qb.skip.mockReturnValue(qb);
      qb.take.mockReturnValue(qb);
      qb.addOrderBy.mockReturnValue(qb);
      return qb;
    }

    it("devuelve el mismo sobre que paginate", async () => {
      const qb = queryBuilder(25);

      const result = await paginarQueryBuilder(qb as never, params);

      expect(result).toEqual({
        data: datos,
        meta: {
          page: 2,
          limit: 10,
          total: 25,
          totalPages: 3,
          hasNext: true,
          hasPrev: true,
        },
      });
    });

    it("acota la consulta a la página pedida", async () => {
      const qb = queryBuilder(25);

      await paginarQueryBuilder(qb as never, params);

      expect(qb.skip).toHaveBeenCalledWith(10);
      expect(qb.take).toHaveBeenCalledWith(10);
    });

    it("respeta el orden de quien construye la consulta y desempata por id", async () => {
      const qb = queryBuilder(2, { "c.name": "ASC" });

      await paginarQueryBuilder(qb as never, params);

      expect(qb.addOrderBy).toHaveBeenCalledTimes(1);
      expect(qb.addOrderBy).toHaveBeenCalledWith("c.id", "ASC");
    });

    it("no repite el id si ya ordena por él", async () => {
      const qb = queryBuilder(2, { "c.id": "DESC" });

      await paginarQueryBuilder(qb as never, params);

      expect(qb.addOrderBy).not.toHaveBeenCalled();
    });

    it("una página vacía no deja hasNext puesto", async () => {
      const qb = queryBuilder(0);
      qb.getManyAndCount.mockResolvedValue([[], 0]);

      const result = await paginarQueryBuilder(qb as never, params);

      expect(result.data).toEqual([]);
      expect(result.meta.totalPages).toBe(0);
      expect(result.meta.hasNext).toBe(false);
    });
  });
});

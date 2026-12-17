import { CanjesService, ESPERA_DE_UN_CANJE_MS } from "./canjes.service";
import { EstadoDelCanje } from "../../entities/canje-de-puntos.entity";

const NEGOCIO = "11111111-1111-4111-8111-111111111111";
const CLIENTE = "22222222-2222-4222-8222-222222222222";
const SOLICITUD = "33333333-3333-4333-8333-333333333333";
const intento = {
  businessId: NEGOCIO,
  clientId: CLIENTE,
  solicitudId: SOLICITUD,
};

/** Canje guardado, con lo mínimo que mira el servicio. */
interface Fila {
  businessId: string;
  clientId: string;
  solicitudId: string;
  puntos: number;
  estado: EstadoDelCanje;
  createdAt: Date;
}

/**
 * Doble de la base: una tabla de canjes en memoria y los movimientos de saldo
 * que pide el servicio a ClientsService. El UPDATE condicionado se reproduce
 * con su RETURNING.
 */
function montar() {
  const tabla: Fila[] = [];
  const clients = {
    redeemLoyaltyPoints: jest.fn().mockResolvedValue(true),
    addLoyaltyPoints: jest.fn().mockResolvedValue(undefined),
  };
  const http = { pedir: jest.fn() };

  const buscar = (businessId: string, solicitudId: string) =>
    tabla.find(
      (f) => f.businessId === businessId && f.solicitudId === solicitudId
    );

  const repo = {
    findOne: jest.fn(
      async ({ where }) => buscar(where.businessId, where.solicitudId) ?? null
    ),
    create: jest.fn((datos) => ({ ...datos })),
    save: jest.fn(async (fila: Fila) => {
      if (!tabla.includes(fila)) {
        fila.createdAt ??= new Date();
        tabla.push(fila);
      }
      return fila;
    }),
    find: jest.fn(async () =>
      tabla.filter(
        (f) =>
          f.estado === EstadoDelCanje.RESERVADO &&
          f.createdAt.getTime() < Date.now() - ESPERA_DE_UN_CANJE_MS
      )
    ),
  };

  const manager = {
    getRepository: () => repo,
    createQueryBuilder: () => {
      const params: Record<string, string> = {};
      let estado: EstadoDelCanje;
      const qb = {
        update: () => qb,
        set: (cambios: { estado: EstadoDelCanje }) => {
          estado = cambios.estado;
          return qb;
        },
        where: (_: string, p: Record<string, string>) => {
          Object.assign(params, p);
          return qb;
        },
        andWhere: (_: string, p: Record<string, string>) => {
          Object.assign(params, p);
          return qb;
        },
        returning: () => qb,
        execute: async () => {
          const fila = buscar(params.businessId, params.solicitudId);
          if (!fila || fila.estado !== EstadoDelCanje.RESERVADO) {
            return { raw: [] };
          }
          fila.estado = estado;
          return { raw: [{ client_id: fila.clientId, puntos: fila.puntos }] };
        },
      };
      return qb;
    },
  };

  const dataSource = {
    transaction: jest.fn(async (trabajo: (m: unknown) => unknown) =>
      trabajo(manager)
    ),
    getRepository: () => repo,
  };

  const service = new CanjesService(
    dataSource as never,
    clients as never,
    http as never
  );
  return { service, tabla, clients, http, manager };
}

/** Deja un canje en la tabla con el estado y la antigüedad indicados. */
function sembrar(
  tabla: Fila[],
  estado: EstadoDelCanje,
  haceMs = ESPERA_DE_UN_CANJE_MS + 1000
) {
  tabla.push({
    ...intento,
    puntos: 40,
    estado,
    createdAt: new Date(Date.now() - haceMs),
  });
}

describe("CanjesService", () => {
  describe("reservar", () => {
    it("descuenta y deja el canje reservado", async () => {
      const { service, tabla, clients } = montar();

      await expect(service.reservar(intento, 40)).resolves.toBe(true);

      expect(clients.redeemLoyaltyPoints).toHaveBeenCalledWith(
        CLIENTE,
        NEGOCIO,
        40,
        expect.anything()
      );
      expect(tabla).toEqual([
        expect.objectContaining({
          puntos: 40,
          estado: EstadoDelCanje.RESERVADO,
        }),
      ]);
    });

    // El reenvío de un cobro cuya respuesta se perdió vuelve a reservar: antes
    // descontaba otra vez.
    it("reservar otra vez el mismo intento no descuenta de nuevo", async () => {
      const { service, clients } = montar();

      await service.reservar(intento, 40);
      await expect(service.reservar(intento, 40)).resolves.toBe(true);

      expect(clients.redeemLoyaltyPoints).toHaveBeenCalledTimes(1);
    });

    it("sin puntos suficientes no deja canje", async () => {
      const { service, tabla, clients } = montar();
      clients.redeemLoyaltyPoints.mockResolvedValue(false);

      await expect(service.reservar(intento, 40)).resolves.toBe(false);
      expect(tabla).toHaveLength(0);
    });

    // El cobro falló, se devolvieron los puntos y el usuario reintenta con el
    // mismo intento: hay que volver a descontarlos.
    it("un intento ya devuelto vuelve a descontarse", async () => {
      const { service, tabla, clients } = montar();
      sembrar(tabla, EstadoDelCanje.DEVUELTO, 0);

      await service.reservar(intento, 40);

      expect(clients.redeemLoyaltyPoints).toHaveBeenCalledTimes(1);
      expect(tabla[0].estado).toBe(EstadoDelCanje.RESERVADO);
    });

    it("si otra reserva del mismo intento gana la carrera, cuenta como hecha", async () => {
      const { service, manager } = montar();
      const repo = manager.getRepository();
      repo.save.mockRejectedValueOnce(
        Object.assign(new Error("duplicate key"), { code: "23505" })
      );

      await expect(service.reservar(intento, 40)).resolves.toBe(true);
    });
  });

  describe("devolver", () => {
    it("devuelve los puntos de un canje reservado y lo marca", async () => {
      const { service, tabla, clients } = montar();
      sembrar(tabla, EstadoDelCanje.RESERVADO, 0);

      await expect(service.devolver(NEGOCIO, SOLICITUD)).resolves.toBe(true);

      expect(clients.addLoyaltyPoints).toHaveBeenCalledWith(
        CLIENTE,
        NEGOCIO,
        40,
        expect.anything()
      );
      expect(tabla[0].estado).toBe(EstadoDelCanje.DEVUELTO);
    });

    // Repetir la devolución, o devolver un canje cuyo cobro existe, regalaría
    // puntos.
    it.each([EstadoDelCanje.DEVUELTO, EstadoDelCanje.CONFIRMADO])(
      "un canje %s no se devuelve",
      async (estado) => {
        const { service, tabla, clients } = montar();
        sembrar(tabla, estado, 0);

        await expect(service.devolver(NEGOCIO, SOLICITUD)).resolves.toBe(false);
        expect(clients.addLoyaltyPoints).not.toHaveBeenCalled();
      }
    );
  });

  describe("barrer", () => {
    it("confirma el canje cuyo cobro existe", async () => {
      const { service, tabla, http, clients } = montar();
      sembrar(tabla, EstadoDelCanje.RESERVADO);
      http.pedir.mockResolvedValue({ existe: true });

      await expect(service.barrer()).resolves.toEqual({
        confirmado: 1,
        devuelto: 0,
        pendiente: 0,
      });
      expect(tabla[0].estado).toBe(EstadoDelCanje.CONFIRMADO);
      expect(clients.addLoyaltyPoints).not.toHaveBeenCalled();
      expect(http.pedir).toHaveBeenCalledWith(
        "payment",
        `/internal/payments/por-solicitud/${SOLICITUD}?businessId=${NEGOCIO}`
      );
    });

    // Es la compensación duradera: la devolución en el momento falló o el
    // proceso cayó, y el cliente no se queda sin sus puntos.
    it("devuelve los puntos del canje sin cobro", async () => {
      const { service, tabla, http, clients } = montar();
      sembrar(tabla, EstadoDelCanje.RESERVADO);
      http.pedir.mockResolvedValue({ existe: false });

      await expect(service.barrer()).resolves.toMatchObject({ devuelto: 1 });
      expect(tabla[0].estado).toBe(EstadoDelCanje.DEVUELTO);
      expect(clients.addLoyaltyPoints).toHaveBeenCalled();
    });

    // Devolver a ciegas regalaría los puntos de un cobro hecho.
    it("si payment no responde, no toca el canje", async () => {
      const { service, tabla, http, clients } = montar();
      sembrar(tabla, EstadoDelCanje.RESERVADO);
      http.pedir.mockRejectedValue(new Error("payment-service no disponible"));

      await expect(service.barrer()).resolves.toMatchObject({ pendiente: 1 });
      expect(tabla[0].estado).toBe(EstadoDelCanje.RESERVADO);
      expect(clients.addLoyaltyPoints).not.toHaveBeenCalled();
    });

    it("no revisa los canjes recientes", async () => {
      const { service, tabla, http } = montar();
      sembrar(tabla, EstadoDelCanje.RESERVADO, 1000);

      await service.barrer();

      expect(http.pedir).not.toHaveBeenCalled();
    });
  });
});

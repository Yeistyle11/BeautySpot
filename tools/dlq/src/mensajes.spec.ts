import { COLA_DE_ESPERA, EVENTS_EXCHANGE } from "@beautyspot/event-types";
import {
  cabecerasDeReproceso,
  coincide,
  describir,
  destinoDeReproceso,
  type MensajeFallido,
} from "./mensajes";

const COLA = "notification.booking.appointment.created";
const cuerpo = Buffer.from(
  JSON.stringify({ eventId: "e-1", eventType: "booking.appointment.created" })
);

/** Un mensaje que reintentó dos veces y luego agotó sus reintentos. */
const cabecerasTrasReintentos = {
  "x-reintentos": 5,
  "x-ultimo-error": "core no responde",
  "x-death": [
    {
      queue: COLA,
      reason: "rejected",
      count: 1,
      time: { value: 1_800_000_000 },
    },
    {
      queue: COLA_DE_ESPERA,
      reason: "expired",
      count: 5,
      time: { value: 1_799_999_000 },
    },
  ],
};

describe("describir", () => {
  it("toma la cola y el motivo del rechazo, no de la cola de espera", () => {
    const m = describir(cuerpo, {
      messageId: "e-1",
      headers: cabecerasTrasReintentos,
    });

    expect(m).toEqual({
      id: "e-1",
      evento: "booking.appointment.created",
      cola: COLA,
      motivo: "rejected",
      ultimoError: "core no responde",
      reintentos: 5,
      muertoEn: new Date(1_800_000_000 * 1000),
    });
  });

  it("sin x-death no sabe de qué cola viene", () => {
    const m = describir(cuerpo, { headers: {} });

    expect(m.cola).toBeNull();
    expect(m.motivo).toBe("publicado directamente");
    expect(m.id).toBe("sin id");
    expect(m.muertoEn).toBeNull();
  });

  it("no revienta con un cuerpo que no es JSON", () => {
    expect(describir(Buffer.from("no json"), {}).evento).toBe("?");
  });

  it("acepta la fecha de x-death como Date o como número", () => {
    const d = new Date("2026-12-01T10:00:00Z");
    expect(
      describir(cuerpo, { headers: { "x-death": [{ queue: COLA, time: d }] } })
        .muertoEn
    ).toEqual(d);
    expect(
      describir(cuerpo, { headers: { "x-death": [{ queue: COLA, time: 10 }] } })
        .muertoEn
    ).toEqual(new Date(10_000));
  });
});

describe("coincide", () => {
  const base: MensajeFallido = {
    id: "e-1",
    evento: "booking.appointment.created",
    cola: COLA,
    motivo: "rejected",
    ultimoError: null,
    reintentos: 5,
    muertoEn: new Date("2026-12-10T00:00:00Z"),
  };

  it("sin filtros, todos", () => {
    expect(coincide(base, {})).toBe(true);
  });

  it("filtra por id, evento y cola", () => {
    expect(coincide(base, { id: "otro" })).toBe(false);
    expect(coincide(base, { evento: "payment.payment.registered" })).toBe(
      false
    );
    expect(coincide(base, { cola: "analytics.x" })).toBe(false);
    expect(coincide(base, { id: "e-1", evento: base.evento, cola: COLA })).toBe(
      true
    );
  });

  it("filtra por rango de fechas y descarta los que no tienen fecha", () => {
    expect(coincide(base, { desde: new Date("2026-12-11") })).toBe(false);
    expect(coincide(base, { hasta: new Date("2026-12-09") })).toBe(false);
    expect(
      coincide(base, {
        desde: new Date("2026-12-09"),
        hasta: new Date("2026-12-11"),
      })
    ).toBe(true);
    expect(
      coincide({ ...base, muertoEn: null }, { desde: new Date("2026-01-01") })
    ).toBe(false);
  });
});

describe("destinoDeReproceso", () => {
  it("vuelve solo a la cola del consumidor que falló", () => {
    expect(
      destinoDeReproceso({
        cola: COLA,
        evento: "booking.appointment.created",
      } as MensajeFallido)
    ).toEqual({ exchange: "", routingKey: COLA });
  });

  it("sin cola conocida, al exchange de eventos con su routing key", () => {
    expect(
      destinoDeReproceso({
        cola: null,
        evento: "booking.appointment.created",
      } as MensajeFallido)
    ).toEqual({
      exchange: EVENTS_EXCHANGE,
      routingKey: "booking.appointment.created",
    });
  });
});

describe("cabecerasDeReproceso", () => {
  it("quita el rastro de muertes y el contador, y conserva el resto", () => {
    expect(
      cabecerasDeReproceso({ ...cabecerasTrasReintentos, traza: "abc" })
    ).toEqual({ traza: "abc" });
    expect(cabecerasDeReproceso()).toEqual({});
  });
});

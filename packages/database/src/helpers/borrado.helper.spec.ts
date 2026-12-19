import type { DataSource } from "typeorm";
import { borrarEnLotes } from "./borrado.helper";

const fuenteQueBorra = (...afectadasPorLlamada: number[]) => {
  const query = jest.fn();
  for (const n of afectadasPorLlamada) query.mockResolvedValueOnce([[], n]);
  return { query } as unknown as DataSource & { query: jest.Mock };
};

describe("borrarEnLotes", () => {
  it("repite el DELETE mientras sale un lote lleno y suma lo borrado", async () => {
    const ds = fuenteQueBorra(3, 3, 1);

    const total = await borrarEnLotes(ds, "DELETE ... LIMIT $2", ["x"], 3);

    expect(total).toBe(7);
    expect(ds.query).toHaveBeenCalledTimes(3);
    expect(ds.query).toHaveBeenLastCalledWith("DELETE ... LIMIT $2", ["x", 3]);
  });

  it("se detiene a la primera si no hay nada que borrar", async () => {
    const ds = fuenteQueBorra(0);

    expect(await borrarEnLotes(ds, "DELETE ...", [], 10)).toBe(0);
    expect(ds.query).toHaveBeenCalledTimes(1);
  });

  it("trata una respuesta sin recuento como nada borrado", async () => {
    const query = jest.fn().mockResolvedValue(undefined);

    expect(
      await borrarEnLotes({ query } as unknown as DataSource, "DELETE ...")
    ).toBe(0);
  });
});

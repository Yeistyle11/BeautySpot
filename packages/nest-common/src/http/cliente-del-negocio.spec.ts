import { BadRequestException } from "@nestjs/common";
import type { InternalHttpClient } from "./internal-http.client";
import { exigirClienteDelNegocio } from "./cliente-del-negocio";

describe("exigirClienteDelNegocio", () => {
  const conRespuesta = (fichas: { id: string }[] | null) =>
    ({
      pedir: jest.fn().mockResolvedValue(fichas),
    }) as unknown as InternalHttpClient & {
      pedir: jest.Mock;
    };

  it("deja pasar la ficha del negocio", async () => {
    const http = conRespuesta([{ id: "cli-1" }]);

    await expect(
      exigirClienteDelNegocio(http, "biz-1", "cli-1")
    ).resolves.toBeUndefined();
    expect(http.pedir).toHaveBeenCalledWith(
      "core",
      "/internal/clients/names?businessId=biz-1&ids=cli-1"
    );
  });

  it.each([[[]], [null]])(
    "rechaza la ficha que core no encuentra en el negocio (%p)",
    async (fichas) => {
      await expect(
        exigirClienteDelNegocio(conRespuesta(fichas), "biz-1", "cli-de-otro")
      ).rejects.toThrow(BadRequestException);
    }
  );

  it("no deja que el id cambie la consulta", async () => {
    const http = conRespuesta([]);

    await exigirClienteDelNegocio(http, "biz-1", "x&businessId=otro").catch(
      () => undefined
    );

    expect(http.pedir.mock.calls[0][1]).toBe(
      "/internal/clients/names?businessId=biz-1&ids=x%26businessId%3Dotro"
    );
  });
});

import { validateSync } from "class-validator";
import { EsImagenSubida } from "./es-imagen-subida.decorator";

class Perfil {
  @EsImagenSubida()
  avatar!: unknown;
}

const errores = (avatar: unknown) =>
  validateSync(Object.assign(new Perfil(), { avatar }));

describe("EsImagenSubida", () => {
  it("acepta una imagen subida a la app", () => {
    expect(
      errores(
        "/media/negocios/11111111-1111-4111-8111-111111111111/profesional/22222222-2222-4222-8222-222222222222.webp"
      )
    ).toHaveLength(0);
  });

  it("acepta la cadena vacía, que quita la imagen", () => {
    expect(errores("")).toHaveLength(0);
  });

  it.each(["https://rastreo.example/pixel.gif", "/media/otra-cosa.png", 7])(
    "rechaza lo que no se subió a la app (%p)",
    (valor) => {
      const [error] = errores(valor);
      expect(error.constraints?.esImagenSubida).toBe(
        "La imagen tiene que subirse desde el panel"
      );
    }
  );
});

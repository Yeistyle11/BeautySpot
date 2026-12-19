import { ValidationPipe, BadRequestException } from "@nestjs/common";
import { EsEmailNormalizado } from "./email.decorator";

/** DTO mínimo para ejercitar el decorador a través del pipe real. */
class ConEmail {
  @EsEmailNormalizado()
  email!: string;
}

// El mismo pipe que monta createMicroserviceApp: con transform activo, el
// @Transform del decorador se aplica antes de validar.
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});
const metadata = { type: "body" as const, metatype: ConEmail };

describe("EsEmailNormalizado", () => {
  it("recorta espacios y pasa el correo a minúsculas", async () => {
    const dto = await pipe.transform(
      { email: "  Owner@Example.COM " },
      metadata
    );

    expect(dto.email).toBe("owner@example.com");
  });

  it("deja igual un correo ya normalizado", async () => {
    const dto = await pipe.transform({ email: "a@x.com" }, metadata);

    expect(dto.email).toBe("a@x.com");
  });

  it("rechaza lo que no es un correo", async () => {
    await expect(
      pipe.transform({ email: "no-es-correo" }, metadata)
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

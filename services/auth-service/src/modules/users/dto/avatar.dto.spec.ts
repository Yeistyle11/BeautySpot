import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { UpdateProfileDto } from "./update-profile.dto";
import { UpdateStaffDto } from "./update-staff.dto";

const SUBIDA =
  "/media/negocios/11111111-1111-4111-8111-111111111111/profesional/22222222-2222-4222-8222-222222222222.webp";

// Una URL externa en el avatar haría de píxel de seguimiento: cada vez que se
// pinta, el navegador de quien mira avisa a quien la sirve.
describe.each([
  ["UpdateProfileDto", UpdateProfileDto],
  ["UpdateStaffDto", UpdateStaffDto],
] as const)("%s.avatar", (_nombre, Dto) => {
  const errores = (avatar: unknown) =>
    validateSync(plainToInstance(Dto as never, { avatar }) as object).filter(
      (e) => e.property === "avatar"
    );

  it("acepta una imagen subida a la app", () => {
    expect(errores(SUBIDA)).toHaveLength(0);
  });

  it("rechaza una URL externa", () => {
    expect(errores("https://rastreo.example/pixel.gif")).toHaveLength(1);
  });
});

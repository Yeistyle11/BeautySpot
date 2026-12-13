import { Reflector } from "@nestjs/core";
import { ROLES_KEY } from "@beautyspot/nest-common";
import { Role } from "@beautyspot/shared-types";
import { BusinessesController } from "../businesses.controller";

/** Roles que admite una ruta del controlador, con los de la clase por defecto. */
function rolesDe(metodo: keyof BusinessesController): Role[] | undefined {
  return new Reflector().getAllAndOverride<Role[]>(ROLES_KEY, [
    BusinessesController.prototype[metodo] as () => unknown,
    BusinessesController,
  ]);
}

describe("BusinessesController · roles", () => {
  it("dar de baja el negocio es solo del dueño (y del super admin)", () => {
    expect(rolesDe("deactivate")).toEqual([Role.OWNER, Role.SUPER_ADMIN]);
  });

  it("editarlo sigue abierto al ADMIN", () => {
    expect(rolesDe("update")).toContain(Role.ADMIN);
  });
});

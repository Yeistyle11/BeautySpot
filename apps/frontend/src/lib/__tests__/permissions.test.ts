import {
  canAccess,
  canDo,
  getPagesForRole,
  getDefaultPath,
  paginaActiva,
  PAGES,
  ACTIONS,
} from "../permissions";

describe("canAccess", () => {
  it("niega el acceso cuando no hay rol", () => {
    expect(canAccess(null, "/dashboard")).toBe(false);
  });

  it("niega el acceso a una ruta que no existe en PAGES", () => {
    expect(canAccess("OWNER", "/dashboard/ruta-inexistente")).toBe(false);
  });

  it("el cliente no tiene Configuración: su contraseña está en su perfil", () => {
    expect(canAccess("CLIENT", "/dashboard/settings")).toBe(false);
    expect(canAccess("CLIENT", "/dashboard/client/profile")).toBe(true);
    expect(getPagesForRole("CLIENT").map((p) => p.path)).not.toContain(
      "/dashboard/settings"
    );
  });

  it("permite el acceso cuando el rol esta en la lista de la pagina", () => {
    expect(canAccess("OWNER", "/dashboard/services")).toBe(true);
  });

  it("niega el acceso cuando el rol no esta en la lista de la pagina", () => {
    expect(canAccess("CLIENT", "/dashboard/services")).toBe(false);
  });

  it("solo matchea /dashboard exacto, no subrutas, para la entrada raiz", () => {
    expect(canAccess("CLIENT", "/dashboard")).toBe(false);
    expect(canAccess("OWNER", "/dashboard")).toBe(true);
  });

  it("matchea subrutas por prefijo para paginas no raiz", () => {
    expect(canAccess("OWNER", "/dashboard/services/algo-mas")).toBe(true);
  });

  it("resuelve el prefijo mas especifico cuando hay paths solapados (client vs clients)", () => {
    // "/dashboard/clients" empieza con "/dashboard/client", asi que las dos
    // entradas de PAGES casan por startsWith: gana la mas larga, sea cual sea el
    // orden en que esten declaradas.
    expect(canAccess("RECEPTIONIST", "/dashboard/clients")).toBe(true);
    expect(canAccess("CLIENT", "/dashboard/clients")).toBe(false);
  });
});

describe("paginaActiva", () => {
  const delCliente = getPagesForRole("CLIENT").map((p) => p.path);

  it.each([
    ["/dashboard/client", "/dashboard/client"],
    ["/dashboard/client/appointments", "/dashboard/client/appointments"],
    ["/dashboard/client/profile", "/dashboard/client/profile"],
    ["/dashboard/client/invoices/abc", "/dashboard/client/invoices"],
  ])("en %s marca solo %s", (ruta, esperada) => {
    expect(paginaActiva(delCliente, ruta)).toBe(esperada);
  });

  it("no confunde una ruta con otra que empieza igual", () => {
    expect(
      paginaActiva(["/dashboard/client"], "/dashboard/clients")
    ).toBeNull();
  });

  it("el inicio del panel no se marca en sus subrutas", () => {
    expect(
      paginaActiva(["/dashboard", "/dashboard/services"], "/dashboard/services")
    ).toBe("/dashboard/services");
    expect(paginaActiva(["/dashboard"], "/dashboard/settings")).toBeNull();
  });
});

describe("canDo", () => {
  // Quien abre la caja tiene que poder cerrarla: con una sola caja abierta por
  // sede, una que nadie puede cerrar impide abrir la del día siguiente.
  it("deja cerrar la caja a los mismos roles que la abren", () => {
    expect(ACTIONS.cash_register_close).toEqual(ACTIONS.cash_register_open);
    expect(canDo("RECEPTIONIST", "cash_register_close")).toBe(true);
  });

  it("niega la accion cuando no hay rol", () => {
    expect(canDo(null, "services_create")).toBe(false);
  });

  it("permite la accion cuando el rol esta autorizado", () => {
    expect(canDo("OWNER", "services_create")).toBe(true);
  });

  it("niega la accion cuando el rol no esta autorizado", () => {
    expect(canDo("CLIENT", "services_create")).toBe(false);
  });

  it("cubre todas las acciones definidas en ACTIONS", () => {
    for (const action of Object.keys(ACTIONS) as (keyof typeof ACTIONS)[]) {
      expect(typeof canDo("OWNER", action)).toBe("boolean");
    }
  });

  it("devuelve false para una accion no definida en ACTIONS", () => {
    // Simula un valor que se cuela en runtime sin pasar por el chequeo de
    // tipos (ej. viniendo de datos externos), no un caso alcanzable por
    // codigo tipado normal tras el fix de ACTIONS con `as const`.
    expect(canDo("OWNER", "accion_inexistente" as keyof typeof ACTIONS)).toBe(
      false
    );
  });

  it("permite las acciones agregadas para corregir permisos", () => {
    expect(canDo("OWNER", "payments_edit")).toBe(true);
    expect(canDo("RECEPTIONIST", "payments_edit")).toBe(false);
    expect(canDo("OWNER", "professionals_delete")).toBe(true);
    expect(canDo("PROFESSIONAL", "professionals_delete")).toBe(false);
  });

  it("recepción confirma y cierra citas", () => {
    expect(canDo("RECEPTIONIST", "appointments_confirm")).toBe(true);
  });

  it("recepción emite facturas pero no les cambia el estado", () => {
    expect(canDo("RECEPTIONIST", "invoices_create")).toBe(true);
    expect(canDo("RECEPTIONIST", "invoices_status")).toBe(false);
    expect(canDo("PROFESSIONAL", "invoices_create")).toBe(false);
  });
});

describe("getPagesForRole", () => {
  it("devuelve un arreglo vacio cuando no hay rol", () => {
    expect(getPagesForRole(null)).toEqual([]);
  });

  it("devuelve solo las paginas accesibles para el rol", () => {
    const pages = getPagesForRole("CLIENT");
    expect(pages.every((p) => p.roles.includes("CLIENT"))).toBe(true);
    expect(pages.length).toBeGreaterThan(0);
  });
});

describe("getDefaultPath", () => {
  it("devuelve /dashboard cuando no hay rol", () => {
    expect(getDefaultPath(null)).toBe("/dashboard");
  });

  it("devuelve la primera pagina accesible para el rol", () => {
    const expected = getPagesForRole("CLIENT")[0].path;
    expect(getDefaultPath("CLIENT")).toBe(expected);
  });

  it("devuelve una ruta valida para cada rol conocido", () => {
    const roles = [
      "SUPER_ADMIN",
      "OWNER",
      "ADMIN",
      "PROFESSIONAL",
      "RECEPTIONIST",
      "CLIENT",
    ] as const;
    for (const role of roles) {
      const path = getDefaultPath(role);
      expect(PAGES.some((p) => p.path === path)).toBe(true);
    }
  });

  it("al cliente le ofrece el escaparate público y no el editor del negocio", () => {
    const rutas = getPagesForRole("CLIENT").map((p) => p.path);

    expect(rutas).toContain("/marketplace");
    expect(rutas).not.toContain("/dashboard/marketplace");
  });

  it("el editor de la ficha sigue siendo del negocio", () => {
    for (const rol of ["OWNER", "ADMIN"] as const) {
      expect(getPagesForRole(rol).map((p) => p.path)).toContain(
        "/dashboard/marketplace"
      );
    }
  });
});

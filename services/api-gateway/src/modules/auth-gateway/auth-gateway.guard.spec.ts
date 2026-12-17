import { ExecutionContext } from "@nestjs/common";
import { AuthGatewayGuard } from "./auth-gateway.guard";

/** Contexto mínimo con las cabeceras que mira el guard. */
function contextoDe(headers: Record<string, string> = {}): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        path: "/api/v1/core/clients",
        method: "GET",
        headers,
      }),
    }),
  } as unknown as ExecutionContext;
}

describe("AuthGatewayGuard", () => {
  let guard: AuthGatewayGuard;
  let superCanActivate: jest.SpyInstance;

  beforeEach(() => {
    guard = new AuthGatewayGuard();
    superCanActivate = jest
      .spyOn(Object.getPrototypeOf(AuthGatewayGuard.prototype), "canActivate")
      .mockResolvedValue(true);
  });

  afterEach(() => jest.restoreAllMocks());

  describe("petición sin credencial", () => {
    // El servicio decide: con @Public() responde, sin él devuelve 401.
    it("pasa como anónima sin validar nada", async () => {
      await expect(guard.canActivate(contextoDe())).resolves.toBe(true);
      expect(superCanActivate).not.toHaveBeenCalled();
    });

    it("una cabecera Authorization que no es Bearer no cuenta", async () => {
      await guard.canActivate(contextoDe({ authorization: "Basic abc" }));
      expect(superCanActivate).not.toHaveBeenCalled();
    });
  });

  describe("petición con credencial", () => {
    it("valida el token de la cookie de sesión", async () => {
      await expect(
        guard.canActivate(contextoDe({ cookie: "bs_access=tok" }))
      ).resolves.toBe(true);
      expect(superCanActivate).toHaveBeenCalled();
    });

    it("valida el token Bearer", async () => {
      await guard.canActivate(contextoDe({ authorization: "Bearer tok" }));
      expect(superCanActivate).toHaveBeenCalled();
    });
  });

  describe("handleRequest", () => {
    it("adjunta el usuario cuando el token es válido", () => {
      const usuario = { userId: "u-1" };
      expect(guard.handleRequest(null, usuario)).toBe(usuario);
    });

    // Con la cookie caducada, el login y la renovación tienen que llegar a
    // auth; lo protegido lo rechaza el servicio, que vuelve a validar.
    it.each([
      ["el token caducado", new Error("jwt expired"), null],
      ["la petición sin usuario", null, false],
    ])("con %s no adjunta usuario ni rechaza", (_caso, error, usuario) => {
      expect(guard.handleRequest(error, usuario)).toBeUndefined();
    });
  });
});

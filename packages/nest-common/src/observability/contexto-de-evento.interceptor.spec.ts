import type { CallHandler, ExecutionContext } from "@nestjs/common";
import { defer, firstValueFrom, of } from "rxjs";
import { ContextoDeEventoInterceptor } from "./contexto-de-evento.interceptor";
import { requestIdActual } from "./request-context";

/** Contexto de Nest con el tipo y los argumentos indicados. */
function contexto(tipo: string, args: unknown[]): ExecutionContext {
  return {
    getType: () => tipo,
    getArgs: () => args,
  } as unknown as ExecutionContext;
}

/** Handler que devuelve el id de petición que ve al ejecutarse. */
const handlerQueMira: CallHandler = {
  handle: () => defer(() => of(requestIdActual())),
};

describe("ContextoDeEventoInterceptor", () => {
  const interceptor = new ContextoDeEventoInterceptor();

  it("ejecuta el handler con el correlationId de las propiedades AMQP", async () => {
    const visto = await firstValueFrom(
      interceptor.intercept(
        contexto("rmq", [
          { correlationId: "del-cuerpo" },
          { properties: { correlationId: "de-propiedades" } },
        ]),
        handlerQueMira
      )
    );

    expect(visto).toBe("de-propiedades");
  });

  it("si las propiedades no lo traen, usa el del cuerpo del evento", async () => {
    const visto = await firstValueFrom(
      interceptor.intercept(
        contexto("rmq", [{ correlationId: "del-cuerpo" }, { properties: {} }]),
        handlerQueMira
      )
    );

    expect(visto).toBe("del-cuerpo");
  });

  it("un correlationId con forma no válida se sustituye por uno nuevo", async () => {
    const visto = await firstValueFrom(
      interceptor.intercept(
        contexto("rmq", [{ correlationId: "con\nsalto" }, {}]),
        handlerQueMira
      )
    );

    expect(visto).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("no toca las peticiones HTTP", async () => {
    const visto = await firstValueFrom(
      interceptor.intercept(contexto("http", []), handlerQueMira)
    );

    expect(visto).toBeUndefined();
  });
});

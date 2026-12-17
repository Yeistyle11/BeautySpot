import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  CODIGO_SECRETO_INTERNO_RECHAZADO,
  secretoAnterior,
} from "../security/secretos-vigentes";
import {
  DEADLINE_HEADER,
  REQUEST_ID_HEADER,
  deadlineActual,
  requestIdActual,
  tiempoRestanteMs,
} from "../observability/request-context";

/** Microservicios a los que se puede llamar por HTTP interno. */
export type ServicioInterno =
  | "auth"
  | "core"
  | "booking"
  | "payment"
  | "notification"
  | "marketplace"
  | "analytics";

/** Puerto local de cada servicio, para cuando no hay variable de entorno. */
const PUERTOS: Record<ServicioInterno, number> = {
  auth: 3001,
  core: 3002,
  booking: 3003,
  payment: 3004,
  notification: 3005,
  marketplace: 3006,
  analytics: 3007,
};

/** El sobre de error con que responden los microservicios. */
export interface SobreDeError {
  code?: string;
  message?: string;
}

/**
 * Estados del otro servicio que no son un rechazo de la petición sino un fallo
 * entre servicios: el secreto interno no cuadra, se agotó su espera o limita
 * el ritmo. Se tratan como un 5xx.
 */
const FALLOS_ENTRE_SERVICIOS = new Set<number>([
  HttpStatus.UNAUTHORIZED,
  HttpStatus.FORBIDDEN,
  HttpStatus.REQUEST_TIMEOUT,
  HttpStatus.TOO_MANY_REQUESTS,
]);

/** Si un estado del otro servicio rechaza la petición y debe llegar tal cual. */
export function esRechazoDeLaPeticion(estado: number): boolean {
  return estado >= 400 && estado < 500 && !FALLOS_ENTRE_SERVICIOS.has(estado);
}

/**
 * Fallo de una llamada entre servicios, que lleva el estado con el que
 * respondió el otro lado. Un rechazo de la petición (400, 404, 409, 422…) se
 * propaga con ese mismo estado y el mensaje del otro servicio; lo demás es un
 * 503.
 */
export class ErrorDeServicioInterno extends HttpException {
  readonly estado: number;

  constructor(estado: number, mensaje: string, sobre?: SobreDeError) {
    const rechazo = esRechazoDeLaPeticion(estado);
    super(
      rechazo
        ? {
            error: {
              ...(sobre?.code ? { code: sobre.code } : {}),
              message: sobre?.message || "La operación no se pudo completar",
            },
          }
        : mensaje,
      rechazo ? estado : HttpStatus.SERVICE_UNAVAILABLE
    );
    this.estado = estado;
    // El mensaje técnico (servicio, estado y ruta) queda para los logs.
    this.message = mensaje;
  }
}

const TIMEOUT_POR_DEFECTO_MS = 5000;

/** Ajustes de una llamada concreta. */
export interface OpcionesLlamada {
  timeoutMs?: number;
  /** Qué se hace si el servicio responde 404: fallar (por defecto) o devolver null. */
  noEncontradoComoNulo?: boolean;
}

/**
 * Cliente de las llamadas HTTP entre microservicios (`/internal/*`), con tiempo
 * límite, secreto interno y desenvoltura del sobre `{ success, data }`.
 */
@Injectable()
export class InternalHttpClient {
  private readonly logger = new Logger(InternalHttpClient.name);

  constructor(private readonly configService: ConfigService) {}

  async pedir<T>(
    servicio: ServicioInterno,
    ruta: string,
    opciones: OpcionesLlamada = {}
  ): Promise<T | null> {
    return this.ejecutar<T>(servicio, ruta, opciones);
  }

  async enviar<T>(
    servicio: ServicioInterno,
    ruta: string,
    cuerpo: unknown,
    opciones: OpcionesLlamada = {}
  ): Promise<T | null> {
    return this.ejecutar<T>(servicio, ruta, opciones, cuerpo);
  }

  /** Resuelve la URL, llama y desenvuelve la respuesta. */
  private async ejecutar<T>(
    servicio: ServicioInterno,
    ruta: string,
    opciones: OpcionesLlamada,
    cuerpo?: unknown
  ): Promise<T | null> {
    const url = `${this.urlDe(servicio)}${ruta}`;
    const respuesta = await this.llamar(servicio, url, opciones, cuerpo);

    if (respuesta.status === 404 && opciones.noEncontradoComoNulo) return null;

    if (!respuesta.ok) {
      throw new ErrorDeServicioInterno(
        respuesta.status,
        `${servicio}-service respondió ${respuesta.status} en ${ruta}`,
        await this.leerSobreDeError(respuesta)
      );
    }

    return this.desenvolver<T>(servicio, ruta, await this.leerJson(respuesta));
  }

  /**
   * Un fichero de otro servicio (un PDF): el cuerpo tal cual, sin sobre JSON.
   * Falla igual que {@link pedir} si el servicio no responde o no da un 2xx.
   */
  async pedirBinario(
    servicio: ServicioInterno,
    ruta: string,
    opciones: OpcionesLlamada = {}
  ): Promise<Buffer> {
    const respuesta = await this.llamar(
      servicio,
      `${this.urlDe(servicio)}${ruta}`,
      opciones
    );
    if (!respuesta.ok) {
      throw new ErrorDeServicioInterno(
        respuesta.status,
        `${servicio}-service respondió ${respuesta.status} en ${ruta}`,
        await this.leerSobreDeError(respuesta)
      );
    }
    return Buffer.from(await respuesta.arrayBuffer());
  }

  /**
   * Igual que {@link pedir} pero devuelve null si el otro servicio falla, en
   * lugar de propagar el error. Para datos accesorios, no para comprobaciones.
   */
  async pedirONulo<T>(
    servicio: ServicioInterno,
    ruta: string,
    opciones: OpcionesLlamada = {}
  ): Promise<T | null> {
    try {
      return await this.pedir<T>(servicio, ruta, opciones);
    } catch (error: unknown) {
      this.logger.warn(
        `No se pudo consultar ${servicio}${ruta}: ${this.mensaje(error)}`
      );
      return null;
    }
  }

  /**
   * Ejecuta la petición con secreto interno y tiempo límite. Si el otro lado
   * rechaza el secreto y hay una rotación en curso, repite con el anterior: el
   * otro servicio puede no haberse reiniciado aún con el nuevo, y así los ocho
   * se actualizan en cualquier orden.
   */
  private async llamar(
    servicio: ServicioInterno,
    url: string,
    opciones: OpcionesLlamada,
    cuerpo?: unknown
  ): Promise<Response> {
    const respuesta = await this.llamarCon(
      this.secreto(),
      servicio,
      url,
      opciones,
      cuerpo
    );
    const anterior = secretoAnterior(this.configService, "INTERNAL_API_SECRET");
    if (
      respuesta.status !== 403 ||
      !anterior ||
      !(await this.rechazoElSecreto(respuesta))
    ) {
      return respuesta;
    }
    return this.llamarCon(anterior, servicio, url, opciones, cuerpo);
  }

  /** Si el 403 es del guard del secreto interno, no de la lógica de la ruta. */
  private async rechazoElSecreto(respuesta: Response): Promise<boolean> {
    const sobre = await this.leerSobreDeError(respuesta.clone());
    return sobre?.code === CODIGO_SECRETO_INTERNO_RECHAZADO;
  }

  private async llamarCon(
    secreto: string,
    servicio: ServicioInterno,
    url: string,
    opciones: OpcionesLlamada,
    cuerpo?: unknown
  ): Promise<Response> {
    const espera = this.esperaMaxima(servicio, opciones);
    try {
      return await fetch(url, {
        method: cuerpo === undefined ? "GET" : "POST",
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
        headers: {
          "x-internal-secret": secreto,
          ...this.cabecerasDeContexto(),
          ...(cuerpo === undefined
            ? {}
            : { "Content-Type": "application/json" }),
        },
        // Corta la espera para que un servicio colgado no retenga el worker.
        signal: AbortSignal.timeout(espera),
      });
    } catch (error: unknown) {
      // La causa (timeout, conexión rechazada, DNS) viaja con el error para
      // que el log diga por qué, no solo que falló.
      throw new ServiceUnavailableException(
        `${servicio}-service no está disponible: ${this.mensaje(error)}`,
        { cause: error }
      );
    }
  }

  /**
   * Lo que se espera a esta llamada: su tiempo límite, recortado a lo que
   * quede antes del deadline de la petición. Si ya no queda nada, ni se llama:
   * el gateway ya respondió y el resultado no le llegaría a nadie.
   */
  private esperaMaxima(
    servicio: ServicioInterno,
    opciones: OpcionesLlamada
  ): number {
    const propia = opciones.timeoutMs ?? TIMEOUT_POR_DEFECTO_MS;
    const restante = tiempoRestanteMs();
    if (restante === undefined) return propia;
    if (restante <= 0) {
      throw new ServiceUnavailableException(
        `No se llama a ${servicio}-service: se agotó el tiempo de la petición`
      );
    }
    return Math.min(propia, restante);
  }

  /** El id y el deadline de la petición en curso, para que viajen al otro lado. */
  private cabecerasDeContexto(): Record<string, string> {
    const cabeceras: Record<string, string> = {};
    const requestId = requestIdActual();
    if (requestId) cabeceras[REQUEST_ID_HEADER] = requestId;
    const deadline = deadlineActual();
    if (deadline !== undefined) cabeceras[DEADLINE_HEADER] = String(deadline);
    return cabeceras;
  }

  /** El `{ error }` del cuerpo de una respuesta fallida, si lo trae. */
  private async leerSobreDeError(
    respuesta: Response
  ): Promise<SobreDeError | undefined> {
    try {
      const cuerpo = (await respuesta.json()) as { error?: unknown } | null;
      const error = cuerpo?.error;
      if (typeof error !== "object" || error === null) return undefined;
      const { code, message } = error as Record<string, unknown>;
      return {
        ...(typeof code === "string" ? { code } : {}),
        ...(typeof message === "string" ? { message } : {}),
      };
    } catch {
      return undefined;
    }
  }

  private async leerJson(respuesta: Response): Promise<unknown> {
    try {
      return await respuesta.json();
    } catch (error: unknown) {
      throw new ServiceUnavailableException(
        `Respuesta no interpretable: ${this.mensaje(error)}`
      );
    }
  }

  /**
   * Saca el dato del sobre `{ success, data }` que ponen los microservicios;
   * acepta respuestas sin sobre y rechaza un sobre sin `data`.
   */
  private desenvolver<T>(
    servicio: ServicioInterno,
    ruta: string,
    cuerpo: unknown
  ): T {
    if (typeof cuerpo !== "object" || cuerpo === null) return cuerpo as T;

    const registro = cuerpo as Record<string, unknown>;
    if (!("success" in registro) && !("data" in registro)) return cuerpo as T;

    if (!("data" in registro)) {
      throw new ServiceUnavailableException(
        `${servicio}-service devolvió una respuesta sin datos en ${ruta}`
      );
    }

    return registro.data as T;
  }

  /** URL base del servicio, de su variable de entorno o del puerto local. */
  private urlDe(servicio: ServicioInterno): string {
    const variable = `${servicio.toUpperCase()}_SERVICE_URL`;
    return this.configService.get<string>(
      variable,
      `http://localhost:${PUERTOS[servicio]}`
    );
  }

  /** Secreto compartido que autentica las llamadas entre servicios. */
  private secreto(): string {
    return this.configService.get<string>("INTERNAL_API_SECRET", "");
  }

  private mensaje(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}

import {
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { nombreDeServicio } from "../../config/nombre-de-servicio";

/** CLOSED: tráfico normal. OPEN: se rechaza sin llamar. HALF_OPEN: pruebas de recuperación. */
export enum CircuitState {
  CLOSED = "CLOSED",
  OPEN = "OPEN",
  HALF_OPEN = "HALF_OPEN",
}

/** Estado que se lleva por servicio para decidir cuándo abrir o cerrar el circuito. */
interface CircuitBreakerState {
  state: CircuitState;
  failures: number;
  lastFailureTime: number;
  successCount: number;
  /** Peticiones de prueba en vuelo mientras está HALF_OPEN. */
  enPrueba: number;
}

/**
 * Si un error dice algo de la salud del servicio. Una `HttpException` 4xx es
 * un rechazo de la petición (cabeceras, tamaño, sesión): no cuenta como fallo,
 * o cualquier cliente podría abrir el circuito para todos los negocios.
 */
export function esFalloDelServicio(error: unknown): boolean {
  return !(error instanceof HttpException && error.getStatus() < 500);
}

/**
 * Circuit breaker por servicio: tras varios fallos seguidos deja de reenviar
 * peticiones a un backend caído y las reintenta pasado un tiempo de espera.
 */
@Injectable()
export class CircuitBreakerService {
  private readonly logger = new Logger(CircuitBreakerService.name);
  private readonly states: Map<string, CircuitBreakerState> = new Map();

  private readonly threshold: number;
  private readonly timeoutMs: number;
  private readonly halfOpenMaxCalls: number;

  constructor(configService: ConfigService) {
    this.threshold = configService.get<number>("CIRCUIT_BREAKER_THRESHOLD", 5);
    this.timeoutMs = configService.get<number>(
      "CIRCUIT_BREAKER_TIMEOUT_MS",
      60000
    );
    this.halfOpenMaxCalls = configService.get<number>(
      "CIRCUIT_BREAKER_HALF_OPEN_MAX_CALLS",
      3
    );
  }

  /**
   * Ejecuta `fn` bajo el breaker del servicio: la rechaza de inmediato si el
   * circuito está OPEN y, pasado el timeout, pasa a HALF_OPEN para tantear con
   * un número limitado de peticiones a la vez.
   */
  async execute<T>(servicio: string, fn: () => Promise<T>): Promise<T> {
    const service = nombreDeServicio(servicio);
    const state = this.getState(service);

    if (state.state === CircuitState.OPEN) {
      if (Date.now() - state.lastFailureTime > this.timeoutMs) {
        this.transitionTo(service, CircuitState.HALF_OPEN);
        this.logger.log(`Circuit breaker HALF_OPEN para ${service}`);
      } else {
        this.logger.warn(`Circuit breaker OPEN para ${service}`);
        throw this.noDisponible(service);
      }
    }

    // En HALF_OPEN solo se tantea con unas pocas: si el servicio sigue mal, el
    // resto del tráfico no se suma a hundirlo mientras se recupera.
    const esPrueba = state.state === CircuitState.HALF_OPEN;
    if (esPrueba) {
      if (state.enPrueba >= this.halfOpenMaxCalls) {
        throw this.noDisponible(service);
      }
      state.enPrueba++;
    }

    try {
      const result = await fn();
      this.onSuccess(service);
      return result;
    } catch (error) {
      // Un rechazo de la petición no es éxito ni fallo: no toca el estado.
      if (esFalloDelServicio(error)) this.onFailure(service, error);
      throw error;
    } finally {
      if (esPrueba && state.enPrueba > 0) state.enPrueba--;
    }
  }

  /**
   * 503 y no 500: el cliente tiene que poder distinguir "el servicio está
   * temporalmente fuera" de "hay un error en mi petición".
   */
  private noDisponible(service: string): ServiceUnavailableException {
    return new ServiceUnavailableException(
      `Servicio ${service} no disponible temporalmente`
    );
  }

  /** Registra un éxito: cierra el circuito tras suficientes pruebas en HALF_OPEN. */
  private onSuccess(service: string): void {
    const state = this.getState(service);

    if (state.state === CircuitState.HALF_OPEN) {
      state.successCount++;
      if (state.successCount >= this.halfOpenMaxCalls) {
        this.transitionTo(service, CircuitState.CLOSED);
        this.logger.log(`Circuit breaker CLOSED para ${service}`);
      }
    } else {
      state.failures = 0;
    }
  }

  /** Registra un fallo y abre el circuito al alcanzar el umbral configurado. */
  private onFailure(service: string, error: unknown): void {
    const state = this.getState(service);
    state.failures++;
    state.lastFailureTime = Date.now();

    const errorMessage =
      error instanceof Error ? error.message : "Error desconocido";
    this.logger.warn(
      `Fallo registrado para ${service}: ${errorMessage} (total: ${state.failures})`
    );

    // Un fallo mientras se tantea vuelve a abrir: el servicio no se ha
    // recuperado.
    if (
      state.state === CircuitState.HALF_OPEN ||
      state.failures >= this.threshold
    ) {
      this.transitionTo(service, CircuitState.OPEN);
      this.logger.warn(`Circuit breaker OPENED para ${service}`);
    }
  }

  /**
   * Cambia el estado del circuito. Cada estado empieza con sus contadores
   * limpios: las pruebas de una recuperación anterior no cuentan para la
   * siguiente.
   */
  private transitionTo(service: string, newState: CircuitState): void {
    const state = this.getState(service);
    state.state = newState;
    state.successCount = 0;
    state.enPrueba = 0;

    if (newState === CircuitState.CLOSED) {
      state.failures = 0;
    }
  }

  /** Devuelve el estado del servicio, inicializándolo en CLOSED la primera vez. */
  private getState(service: string): CircuitBreakerState {
    if (!this.states.has(service)) {
      this.states.set(service, {
        state: CircuitState.CLOSED,
        failures: 0,
        lastFailureTime: 0,
        successCount: 0,
        enPrueba: 0,
      });
    }
    return this.states.get(service)!;
  }

  /** Estado actual de un servicio, o undefined si aún no ha tenido tráfico. */
  getStateInfo(service: string): CircuitBreakerState | undefined {
    return this.states.get(nombreDeServicio(service));
  }

  /** Borra el estado de un servicio para forzar el cierre del circuito. */
  reset(servicio: string): void {
    const service = nombreDeServicio(servicio);
    this.states.delete(service);
    this.logger.log(`Circuit breaker reset para ${service}`);
  }

  /** Estado de todos los servicios rastreados; usado para observabilidad. */
  getAllStates(): Record<string, CircuitBreakerState> {
    return Object.fromEntries(this.states);
  }
}

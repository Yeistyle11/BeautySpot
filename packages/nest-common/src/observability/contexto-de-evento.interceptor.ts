import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from "@nestjs/common";
import { randomUUID } from "crypto";
import { Observable } from "rxjs";
import { conContextoPeticion, esRequestIdValido } from "./request-context";

/** Tipo de contexto con que `@golevelup/nestjs-rabbitmq` invoca a los handlers. */
const CONTEXTO_RABBIT = "rmq";

/** Lo que interesa del evento y del mensaje AMQP que recibe un handler. */
interface EventoRecibido {
  correlationId?: unknown;
}
interface MensajeAmqp {
  properties?: { correlationId?: unknown };
}

/**
 * Ejecuta cada handler de evento con el `correlationId` del evento como id de
 * petición: así su log y las llamadas internas que haga llevan el mismo id que
 * la petición que lo originó en otro servicio.
 */
@Injectable()
export class ContextoDeEventoInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType<string>() !== CONTEXTO_RABBIT) return next.handle();

    const [evento, mensaje] =
      context.getArgs<[EventoRecibido?, MensajeAmqp?]>();
    const candidato =
      mensaje?.properties?.correlationId ?? evento?.correlationId;
    const requestId = esRequestIdValido(candidato) ? candidato : randomUUID();

    return new Observable((suscriptor) =>
      conContextoPeticion({ requestId }, () =>
        next.handle().subscribe(suscriptor)
      )
    );
  }
}

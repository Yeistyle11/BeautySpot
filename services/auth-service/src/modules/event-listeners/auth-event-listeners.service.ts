import { Injectable, Logger } from "@nestjs/common";
import { RabbitSubscribe } from "@golevelup/nestjs-rabbitmq";
import { BusinessCreatedEvent, EventNames } from "@beautyspot/event-types";
import { Role } from "@beautyspot/shared-types";
import { suscripcion } from "@beautyspot/nest-common";
import { MembershipsService } from "../memberships/memberships.service";

/** Eventos de otros servicios que cambian a quién pertenece cada negocio. */
@Injectable()
export class AuthEventListeners {
  private readonly logger = new Logger(AuthEventListeners.name);

  constructor(private readonly memberships: MembershipsService) {}

  /**
   * Un negocio recién confirmado en core: su dueño queda como OWNER. Core ya lo
   * pide al confirmar; el evento lo garantiza si esa llamada falló. Repetirlo
   * no crea nada, así que no lleva control de duplicados.
   */
  @RabbitSubscribe(suscripcion("auth", EventNames.CORE_BUSINESS_CREATED))
  async handleBusinessCreated(event: BusinessCreatedEvent): Promise<void> {
    const { businessId, ownerId } = event.payload;
    // Un alta sin dueño (la de SUPER_ADMIN) no tiene a quién vincular.
    if (!ownerId) return;

    await this.memberships.asegurar({
      userId: ownerId,
      businessId,
      role: Role.OWNER,
      invitedBy: ownerId,
    });
    this.logger.log(`Dueño ${ownerId} asegurado en el negocio ${businessId}`);
  }
}

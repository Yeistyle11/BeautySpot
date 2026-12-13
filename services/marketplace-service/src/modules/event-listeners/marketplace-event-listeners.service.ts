import { Injectable, Logger } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { RabbitSubscribe } from "@golevelup/nestjs-rabbitmq";
import {
  BusinessUpdatedEvent,
  ClientMergedEvent,
  EventNames,
  ProfessionalCreatedEvent,
  ProfessionalUpdatedEvent,
} from "@beautyspot/event-types";
import { BusinessProfileEntity } from "../../entities/business-profile.entity";
import { BusinessProfilesService } from "../business-profiles/business-profiles.service";
import { ReviewEntity } from "../../entities/review.entity";
import { ProfessionalProfilesService } from "../professional-profiles/professional-profiles.service";
import { suscripcion } from "@beautyspot/nest-common";

/**
 * Campos del negocio que el perfil público duplica, y con qué nombre los guarda.
 */
const CAMPOS_ESPEJADOS: Record<string, keyof BusinessProfileEntity> = {
  name: "name",
  description: "description",
  logo: "logo",
  coverImage: "coverImage",
  phone: "phone",
  email: "email",
  address: "address",
  city: "city",
  state: "state",
  country: "country",
  latitude: "lat",
  longitude: "lng",
  businessType: "businessType",
};

/** Mantiene al día la copia que el marketplace guarda de los datos del negocio. */
@Injectable()
export class MarketplaceEventListeners {
  private readonly logger = new Logger(MarketplaceEventListeners.name);

  constructor(
    @InjectRepository(BusinessProfileEntity)
    private readonly repo: Repository<BusinessProfileEntity>,
    private readonly profiles: BusinessProfilesService,
    @InjectRepository(ReviewEntity)
    private readonly reviewRepo: Repository<ReviewEntity>,
    private readonly professionals: ProfessionalProfilesService
  ) {}

  /**
   * Copia al perfil público los campos que hayan cambiado en el negocio, si ya
   * tiene perfil, e invalida su caché. Repetir el parche deja el mismo estado,
   * así que no lleva control de duplicados.
   */
  @RabbitSubscribe(suscripcion("marketplace", EventNames.CORE_BUSINESS_UPDATED))
  async handleBusinessUpdated(event: BusinessUpdatedEvent): Promise<void> {
    const { businessId, changes } = event.payload;

    const parche: Partial<BusinessProfileEntity> = {};
    for (const [campoNegocio, campoPerfil] of Object.entries(
      CAMPOS_ESPEJADOS
    )) {
      if (campoNegocio in changes) {
        (parche as Record<string, unknown>)[campoPerfil] =
          changes[campoNegocio];
      }
    }

    if (Object.keys(parche).length === 0) return;

    const actualizado = await this.repo.update({ businessId }, parche);
    if (!actualizado.affected) {
      this.logger.debug(
        `El negocio ${businessId} no tiene perfil publico todavia`
      );
      return;
    }

    await this.profiles.invalidarCache(businessId);

    this.logger.log(
      `Perfil de ${businessId} sincronizado: ${Object.keys(parche).join(", ")}`
    );
  }

  /** Un profesional nuevo en core: se le abre su perfil en el escaparate. */
  @RabbitSubscribe(
    suscripcion("marketplace", EventNames.CORE_PROFESSIONAL_CREATED)
  )
  async handleProfessionalCreated(
    event: ProfessionalCreatedEvent
  ): Promise<void> {
    await this.professionals.sincronizar(event.payload);
    await this.profiles.invalidarCache(event.payload.businessId);
  }

  /**
   * Nombre, foto y si sigue activo. Crea el perfil si no existía: los
   * profesionales anteriores a la sincronía lo reciben en su primera edición.
   */
  @RabbitSubscribe(
    suscripcion("marketplace", EventNames.CORE_PROFESSIONAL_UPDATED)
  )
  async handleProfessionalUpdated(
    event: ProfessionalUpdatedEvent
  ): Promise<void> {
    await this.professionals.sincronizar(event.payload);
    await this.profiles.invalidarCache(event.payload.businessId);
  }

  /**
   * Dos fichas del mismo cliente pasaron a ser una: las resenas de la absorbida
   * pasan a la ficha buena, que es donde el negocio mira el historial.
   */
  @RabbitSubscribe(suscripcion("marketplace", EventNames.CORE_CLIENT_MERGED))
  async handleClientMerged(event: ClientMergedEvent): Promise<void> {
    const { businessId, supervivienteId, absorbidoId } = event.payload;

    // Reasignar es idempotente: una reentrega no encuentra ya nada que mover.
    const { affected } = await this.reviewRepo.update(
      { businessId, clientId: absorbidoId },
      { clientId: supervivienteId }
    );

    this.logger.log(
      `Fusion de clientes ${absorbidoId} -> ${supervivienteId}: ${affected ?? 0} las resenas reasignadas`
    );
  }
}

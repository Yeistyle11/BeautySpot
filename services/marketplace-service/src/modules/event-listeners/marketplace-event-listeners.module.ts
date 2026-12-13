import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";
import { RabbitMQModule } from "@golevelup/nestjs-rabbitmq";

import { BusinessProfileEntity } from "../../entities/business-profile.entity";
import { ReviewEntity } from "../../entities/review.entity";
import { ProfessionalProfileEntity } from "../../entities/professional-profile.entity";
import { MarketplaceEventListeners } from "./marketplace-event-listeners.service";
import { BusinessProfilesModule } from "../business-profiles/business-profiles.module";
import { opcionesDeRabbitMQ } from "@beautyspot/nest-common";

@Module({
  imports: [
    // Las reseñas de la ficha absorbida se reasignan al fusionar dos clientes, y
    // el perfil de un profesional copia su nombre y su foto de core.
    TypeOrmModule.forFeature([
      BusinessProfileEntity,
      ReviewEntity,
      ProfessionalProfileEntity,
    ]),
    BusinessProfilesModule,
    RabbitMQModule.forRootAsync({
      inject: [ConfigService],
      useFactory: opcionesDeRabbitMQ,
    }),
  ],
  providers: [MarketplaceEventListeners],
  exports: [MarketplaceEventListeners],
})
/** Registra los listeners de eventos de RabbitMQ del marketplace. */
export class MarketplaceEventListenersModule {}

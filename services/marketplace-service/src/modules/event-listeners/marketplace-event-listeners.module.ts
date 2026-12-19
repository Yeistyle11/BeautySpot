import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";
import { RabbitMQModule } from "@golevelup/nestjs-rabbitmq";

import { BusinessProfileEntity } from "../../entities/business-profile.entity";
import { ReviewEntity } from "../../entities/review.entity";
import { MarketplaceEventListeners } from "./marketplace-event-listeners.service";
import { BusinessProfilesModule } from "../business-profiles/business-profiles.module";
import { ProfessionalProfilesModule } from "../professional-profiles/professional-profiles.module";
import { opcionesDeRabbitMQ } from "@beautyspot/nest-common";

@Module({
  imports: [
    // Las reseñas de la ficha absorbida se reasignan al fusionar dos clientes.
    TypeOrmModule.forFeature([BusinessProfileEntity, ReviewEntity]),
    BusinessProfilesModule,
    // Los perfiles de profesionales los crea y actualiza el bus.
    ProfessionalProfilesModule,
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

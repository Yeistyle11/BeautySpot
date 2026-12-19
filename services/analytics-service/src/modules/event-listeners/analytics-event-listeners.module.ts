import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { RabbitMQModule } from "@golevelup/nestjs-rabbitmq";

import { AnalyticsEventListeners } from "./analytics-event-listeners.service";
import { MetricsModule } from "../metrics/metrics.module";
import {
  ZonaDelNegocioModule,
  opcionesDeRabbitMQ,
} from "@beautyspot/nest-common";

/** Módulo que suscribe el analytics-service a los eventos de RabbitMQ para alimentar las métricas. */
@Module({
  imports: [
    MetricsModule,
    ZonaDelNegocioModule,
    RabbitMQModule.forRootAsync({
      inject: [ConfigService],
      useFactory: opcionesDeRabbitMQ,
    }),
  ],
  providers: [AnalyticsEventListeners],
  exports: [AnalyticsEventListeners],
})
export class AnalyticsEventListenersModule {}

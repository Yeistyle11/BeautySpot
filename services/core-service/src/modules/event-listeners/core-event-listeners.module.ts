import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { RabbitMQModule } from "@golevelup/nestjs-rabbitmq";

import { ClientsModule } from "../clients/clients.module";
import { CanjesModule } from "../canjes/canjes.module";
import { CoreEventListeners } from "./core-event-listeners.service";
import { opcionesDeRabbitMQ } from "@beautyspot/nest-common";

@Module({
  imports: [
    ClientsModule,
    CanjesModule,
    RabbitMQModule.forRootAsync({
      inject: [ConfigService],
      useFactory: opcionesDeRabbitMQ,
    }),
  ],
  providers: [CoreEventListeners],
  exports: [CoreEventListeners],
})
/** Registra los listeners de eventos de RabbitMQ del core. */
export class CoreEventListenersModule {}

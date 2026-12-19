import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { RabbitMQModule } from "@golevelup/nestjs-rabbitmq";
import { opcionesDeRabbitMQ } from "@beautyspot/nest-common";
import { MembershipsModule } from "../memberships/memberships.module";
import { AuthEventListeners } from "./auth-event-listeners.service";

/** Registra los consumidores de RabbitMQ de auth. */
@Module({
  imports: [
    MembershipsModule,
    RabbitMQModule.forRootAsync({
      inject: [ConfigService],
      useFactory: opcionesDeRabbitMQ,
    }),
  ],
  providers: [AuthEventListeners],
})
export class AuthEventListenersModule {}

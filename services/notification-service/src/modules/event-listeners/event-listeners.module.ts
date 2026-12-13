import { Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { RabbitMQModule } from "@golevelup/nestjs-rabbitmq";

import { AvisosService } from "./avisos.service";
import { CuentaListeners } from "./cuenta.listeners";
import { AgendaListeners } from "./agenda.listeners";
import { CobrosListeners } from "./cobros.listeners";
import { ClienteListeners } from "./cliente.listeners";
import { EmailsModule } from "../emails/emails.module";
import { DataEnricherModule } from "../data-enricher/data-enricher.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { NotificationPreferencesModule } from "../notification-preferences/notification-preferences.module";
import { opcionesDeRabbitMQ } from "@beautyspot/nest-common";

@Module({
  imports: [
    EmailsModule,
    DataEnricherModule,
    NotificationsModule,
    NotificationPreferencesModule,
    RabbitMQModule.forRootAsync({
      inject: [ConfigService],
      useFactory: opcionesDeRabbitMQ,
    }),
  ],
  providers: [
    AvisosService,
    CuentaListeners,
    AgendaListeners,
    CobrosListeners,
    ClienteListeners,
  ],
  exports: [
    CuentaListeners,
    AgendaListeners,
    CobrosListeners,
    ClienteListeners,
  ],
})
/**
 * Registra los listeners que avisan al cliente por correo y en la aplicación,
 * uno por dominio, sobre el envío común de `AvisosService`.
 */
export class EventListenersModule {}

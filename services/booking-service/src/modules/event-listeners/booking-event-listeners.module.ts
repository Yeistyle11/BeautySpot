import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { ConfigService } from "@nestjs/config";
import { RabbitMQModule } from "@golevelup/nestjs-rabbitmq";

import {
  ZonaDelNegocioModule,
  opcionesDeRabbitMQ,
} from "@beautyspot/nest-common";
import { BookingEventListeners } from "./booking-event-listeners.service";
import { AvailabilityModule } from "../availability/availability.module";
import { AppointmentsModule } from "../appointments/appointments.module";
import { Appointment } from "../../entities/appointment.entity";

@Module({
  imports: [
    AvailabilityModule,
    // De aqui salen los servicios que cachean el horario y la politica.
    AppointmentsModule,
    // El huso cacheado se olvida cuando core anuncia que el negocio cambio.
    ZonaDelNegocioModule,
    // Las citas de la ficha absorbida se reasignan al fusionar dos clientes.
    TypeOrmModule.forFeature([Appointment]),
    RabbitMQModule.forRootAsync({
      inject: [ConfigService],
      useFactory: opcionesDeRabbitMQ,
    }),
  ],
  providers: [BookingEventListeners],
  exports: [BookingEventListeners],
})
/** Registra los listeners de eventos de RabbitMQ del booking-service. */
export class BookingEventListenersModule {}

import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { ConfigService } from "@nestjs/config";
import { RabbitMQModule } from "@golevelup/nestjs-rabbitmq";

import { PaymentEntity } from "../payments/payment.entity";
import { InvoiceEntity } from "../invoices/invoice.entity";
import { PaymentEventListeners } from "./payment-event-listeners.service";
import { opcionesDeRabbitMQ } from "@beautyspot/nest-common";

@Module({
  imports: [
    TypeOrmModule.forFeature([PaymentEntity, InvoiceEntity]),
    RabbitMQModule.forRootAsync({
      inject: [ConfigService],
      useFactory: opcionesDeRabbitMQ,
    }),
  ],
  providers: [PaymentEventListeners],
  exports: [PaymentEventListeners],
})
/**
 * Registra los listeners de RabbitMQ del payment-service. Hasta la fusion de
 * clientes este servicio solo publicaba eventos; ahora tambien consume.
 */
export class PaymentEventListenersModule {}

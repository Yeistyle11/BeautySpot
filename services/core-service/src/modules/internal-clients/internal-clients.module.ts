import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { Client } from "../../entities/client.entity";
import { InternalClientsController } from "./internal-clients.controller";
import { ClientsModule } from "../clients/clients.module";
import { CanjesModule } from "../canjes/canjes.module";

@Module({
  imports: [TypeOrmModule.forFeature([Client]), ClientsModule, CanjesModule],
  controllers: [InternalClientsController],
})
/** Cablea el endpoint interno para resolver/crear clientes de reservas. */
export class InternalClientsModule {}

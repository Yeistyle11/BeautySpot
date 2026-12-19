import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { CanjeDePuntos } from "../../entities/canje-de-puntos.entity";
import { ClientsModule } from "../clients/clients.module";
import { CanjesService } from "./canjes.service";
import { CanjesHuerfanosWorker } from "./canjes-huerfanos.worker";

@Module({
  imports: [TypeOrmModule.forFeature([CanjeDePuntos]), ClientsModule],
  providers: [CanjesService, CanjesHuerfanosWorker],
  exports: [CanjesService],
})
/** Cablea los canjes de puntos y su barrido de huérfanos. */
export class CanjesModule {}

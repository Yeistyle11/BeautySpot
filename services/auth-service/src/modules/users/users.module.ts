import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { OutboxModule, InternalHttpModule } from "@beautyspot/nest-common";
import { UsersService } from "./users.service";
import { UsersController, InternalUsersController } from "./users.controller";
import { User } from "../../entities/user.entity";
import { Membership } from "../../entities/membership.entity";
import { AuditLog } from "../../entities/audit-log.entity";
import { AuthModule } from "../auth/auth.module";

@Module({
  imports: [
    TypeOrmModule.forFeature([User, Membership, AuditLog]),
    OutboxModule,
    InternalHttpModule,
    // Reutiliza el flujo de recuperación para que el reseteo de un admin envíe
    // un enlace al titular en vez de fijarle la contraseña.
    AuthModule,
  ],
  controllers: [UsersController, InternalUsersController],
  providers: [UsersService],
  exports: [UsersService],
})
/** Cablea el controlador y servicio de usuarios y gestión de staff. */
export class UsersModule {}

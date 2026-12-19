import {
  Controller,
  Post,
  Get,
  Body,
  HttpCode,
  HttpStatus,
} from "@nestjs/common";
import { AuthService } from "./auth.service";
import { RegisterDto } from "./dto/register.dto";
import { LoginDto } from "./dto/login.dto";
import { ChangePasswordDto } from "./dto/change-password.dto";
import { ResetPasswordDto, ValidarTokenDto } from "./dto/reset-password.dto";
import { ForgotPasswordDto } from "./dto/forgot-password.dto";
import { VerifyEmailDto } from "./dto/verify-email.dto";
import {
  Public,
  CurrentUser,
  SkipBusinessScope,
  SesionVerificable,
  IpDelCliente,
} from "@beautyspot/nest-common";

/** Endpoints HTTP de autenticación; las rutas @Public no requieren token. */
@Controller()
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /** Registra una cuenta nueva y encola el correo de confirmación. */
  @Public()
  @Post("register")
  @HttpCode(HttpStatus.CREATED)
  async register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  /** Confirma el correo con el token del enlace y fija la contraseña. */
  @Public()
  @Post("verify-email")
  @HttpCode(HttpStatus.OK)
  async verifyEmail(@Body() dto: VerifyEmailDto) {
    return this.authService.verifyEmail(dto.token, dto.password);
  }

  /** Dice si el enlace de confirmación sigue sirviendo, sin gastarlo. */
  @Public()
  @Post("verify-email/validez")
  @HttpCode(HttpStatus.OK)
  async validezDeLaVerificacion(@Body() dto: ValidarTokenDto) {
    return this.authService.tokenDeVerificacionValido(dto.token);
  }

  @Public()
  @Post("resend-verification")
  @HttpCode(HttpStatus.OK)
  async resendVerification(@Body() dto: ForgotPasswordDto) {
    return this.authService.resendVerification(dto.email);
  }

  /** Inicia sesión con email y contraseña. */
  @Public()
  @Post("login")
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: LoginDto, @IpDelCliente() ip: string) {
    return this.authService.login(dto, ip);
  }

  /** Emite un nuevo par de tokens a partir de un refresh token válido. */
  @Public()
  @Post("refresh")
  @HttpCode(HttpStatus.OK)
  async refreshToken(@Body("refreshToken") refreshToken: string) {
    return this.authService.refreshToken(refreshToken);
  }

  /** Inicia el flujo de recuperación de contraseña por email. */
  @Public()
  @Post("forgot-password")
  @HttpCode(HttpStatus.OK)
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto.email);
  }

  /** Dice si el enlace de recuperación sigue sirviendo, sin gastarlo. */
  @Public()
  @Post("reset-password/validez")
  @HttpCode(HttpStatus.OK)
  async validezDelReseteo(@Body() dto: ValidarTokenDto) {
    return this.authService.tokenDeReseteoValido(dto.token);
  }

  /** Restablece la contraseña usando el token de recuperación. */
  @Public()
  @Post("reset-password")
  @HttpCode(HttpStatus.OK)
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @SkipBusinessScope()
  @SesionVerificable()
  @Post("change-password")
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @CurrentUser("userId") userId: string,
    @Body() dto: ChangePasswordDto
  ) {
    return this.authService.changePassword(userId, dto);
  }

  @SkipBusinessScope()
  @Post("logout")
  @HttpCode(HttpStatus.OK)
  async logout(@CurrentUser("userId") userId: string) {
    return this.authService.logout(userId);
  }

  @SkipBusinessScope()
  @Get("me")
  async getMe(@CurrentUser("userId") userId: string) {
    return this.authService.getMe(userId);
  }
}

import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, EntityManager, Not, IsNull, Repository } from "typeorm";
import { ConfigService } from "@nestjs/config";
import * as bcrypt from "bcryptjs";
import { User } from "../../entities/user.entity";
import { Membership } from "../../entities/membership.entity";
import { AuditLog } from "../../entities/audit-log.entity";
import { CreateStaffDto } from "./dto/create-staff.dto";
import { UpdateStaffDto } from "./dto/update-staff.dto";
import { puedeAsignarRol } from "../memberships/dto/membership.dto";
import { AuthService } from "../auth/auth.service";
import { toSafeUser, SafeUser } from "./dto/user-response.dto";
import { Role } from "@beautyspot/shared-types";
import {
  TokenVersionStore,
  OutboxService,
  InternalHttpClient,
} from "@beautyspot/nest-common";

/** Membresía con el nombre del negocio, lista para pintar el selector. */
export interface MembresiaConNegocio {
  id: string;
  businessId: string;
  role: string;
  businessName: string;
}
import {
  EventNames,
  type UserProfileUpdatedPayload,
} from "@beautyspot/event-types";

/**
 * Gestiona las cuentas de usuario y el staff de cada negocio: consultas,
 * perfil propio y operaciones administrativas (alta, edición, reseteo y baja).
 */
@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Membership)
    private readonly membershipRepository: Repository<Membership>,
    @InjectRepository(AuditLog)
    private readonly auditLogRepository: Repository<AuditLog>,
    private readonly configService: ConfigService,
    private readonly dataSource: DataSource,
    private readonly tokenVersionStore: TokenVersionStore,
    private readonly outboxService: OutboxService,
    private readonly http: InternalHttpClient,
    private readonly authService: AuthService
  ) {}

  /**
   * Versión de token guardada del usuario, leída de la tabla y no de la caché:
   * es la que consultan los demás servicios cuando Redis no tiene el dato. Un
   * usuario que ya no existe da 0, como quien nunca revocó nada.
   */
  async versionDeToken(id: string): Promise<number> {
    const row = await this.userRepository.findOne({
      where: { id },
      select: { id: true, tokenVersion: true },
    });
    return row?.tokenVersion ?? 0;
  }

  /** Correo, nombre y fecha de nacimiento de una cuenta; null si no existe. */
  async contacto(id: string): Promise<{
    email: string;
    name: string;
    birthDate: string | null;
  } | null> {
    const row = await this.userRepository.findOne({
      where: { id },
      select: { id: true, email: true, name: true, birthDate: true },
    });
    return row
      ? { email: row.email, name: row.name, birthDate: row.birthDate ?? null }
      : null;
  }

  /** Busca un usuario por id; lanza 404 si no existe. */
  async findById(id: string): Promise<User> {
    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) {
      throw new NotFoundException("Usuario no encontrado");
    }
    return user;
  }

  /** Busca un usuario por email; devuelve null si no existe. */
  async findByEmail(email: string): Promise<User | null> {
    return this.userRepository.findOne({ where: { email } });
  }

  /**
   * Lista el staff del negocio, incluidos los desactivados: la interfaz los
   * muestra con su estado y ofrece reactivarlos.
   */
  async findByBusiness(businessId: string): Promise<
    (SafeUser & {
      membershipId: string;
      role: string;
      membershipActive: boolean;
      joinedAt: Date;
    })[]
  > {
    const memberships = await this.membershipRepository.find({
      where: { businessId },
      relations: ["user"],
    });

    // `active` es el de este negocio: lo que se activa y desactiva desde aquí
    // es la membresía, no la cuenta, que puede ser de alguien que trabaja
    // también en otro sitio.
    return memberships.map((m) => ({
      ...toSafeUser(m.user),
      active: m.active && m.user.active,
      membershipId: m.id,
      role: m.role,
      membershipActive: m.active,
      joinedAt: m.acceptedAt || m.createdAt,
    }));
  }

  /**
   * Obtiene un usuario con su membresia en un negocio especifico.
   */
  async findByIdAndBusiness(
    userId: string,
    businessId: string
  ): Promise<SafeUser & { role: string; membershipId: string }> {
    const membership = await this.membershipRepository.findOne({
      where: { userId, businessId },
      relations: ["user"],
    });

    if (!membership) {
      throw new NotFoundException("Usuario no encontrado en este negocio");
    }

    return {
      ...toSafeUser(membership.user),
      role: membership.role,
      membershipId: membership.id,
    };
  }

  /** Actualiza el perfil propio y lo publica por el outbox. */
  async updateProfile(
    id: string,
    data: {
      name?: string;
      phone?: string;
      avatar?: string;
      birthDate?: string | null;
    }
  ): Promise<SafeUser> {
    const guardado = await this.dataSource.transaction(async (manager) => {
      const repo = manager.getRepository(User);
      await repo.update(id, data);
      const user = await repo.findOne({ where: { id } });
      if (!user) throw new NotFoundException("Usuario no encontrado");

      const payload: UserProfileUpdatedPayload = {
        userId: user.id,
        name: user.name,
        phone: user.phone ?? null,
        birthDate: user.birthDate ?? null,
      };
      await this.outboxService.enqueue(manager, {
        eventType: EventNames.AUTH_USER_PROFILE_UPDATED,
        aggregateType: "users",
        aggregateId: user.id,
        payload: { ...payload },
      });
      return user;
    });
    return toSafeUser(guardado);
  }

  /** Desactiva la propia cuenta (baja lógica). */
  async deactivate(id: string): Promise<void> {
    await this.userRepository.update(id, { active: false });
  }

  /** Devuelve las membresías activas y ya aceptadas de un usuario. */
  async getUserMemberships(userId: string): Promise<MembresiaConNegocio[]> {
    const memberships = await this.membershipRepository.find({
      where: { userId, active: true, acceptedAt: Not(IsNull()) },
    });
    if (memberships.length === 0) return [];

    const porId = await this.nombresDeNegocio(
      memberships.map((m) => m.businessId)
    );

    return memberships.map((m) => ({
      id: m.id,
      businessId: m.businessId,
      role: m.role,
      businessName: porId.get(m.businessId) ?? "",
    }));
  }

  /**
   * Nombre de cada negocio, resuelto en core. Falla en abierto: sin el, las
   * membresias se listan igual.
   */
  private async nombresDeNegocio(ids: string[]): Promise<Map<string, string>> {
    try {
      const nombres = await this.http.enviar<{ id: string; name: string }[]>(
        "core",
        "/internal/businesses/names",
        { ids }
      );
      return new Map((nombres ?? []).map((n) => [n.id, n.name]));
    } catch (error) {
      this.logger.warn(
        `No se pudieron resolver los nombres de ${ids.length} negocio(s): ${(error as Error).message}`
      );
      return new Map();
    }
  }

  /**
   * Crea un usuario, hashea la contrasena y le asigna una membresia en el
   * negocio con el rol indicado. La cuenta nace con el correo confirmado.
   */
  async createStaff(
    businessId: string,
    dto: CreateStaffDto,
    actorRole: Role
  ): Promise<SafeUser & { membershipId: string; role: string }> {
    // Un ADMIN no puede crear una cuenta ya con el rol de dueño del negocio.
    if (!puedeAsignarRol(actorRole, dto.role)) {
      throw new ForbiddenException(
        "No tienes permiso para asignar el rol de dueño"
      );
    }

    const existing = await this.userRepository.findOne({
      where: { email: dto.email },
    });
    if (existing) {
      throw new ConflictException("No se pudo crear la cuenta");
    }

    const saltRounds = Number(
      this.configService.get<string>("BCRYPT_SALT_ROUNDS", "12")
    );
    const hashedPassword = await bcrypt.hash(dto.password, saltRounds);

    return this.dataSource.transaction(async (manager) => {
      const userRepo = manager.getRepository(User);
      const membershipRepo = manager.getRepository(Membership);

      const user = userRepo.create({
        email: dto.email,
        password: hashedPassword,
        name: dto.name,
        phone: dto.phone,
        emailVerified: true,
      });
      await userRepo.save(user);

      const membership = membershipRepo.create({
        userId: user.id,
        businessId,
        role: dto.role,
        acceptedAt: new Date(),
      });
      await membershipRepo.save(membership);

      await this.logAction(
        user.id,
        "STAFF_ACCOUNT_CREATED",
        "users",
        user.id,
        businessId,
        manager
      );

      await this.outboxService.enqueue(manager, {
        eventType: EventNames.AUTH_USER_REGISTERED,
        aggregateType: "users",
        aggregateId: user.id,
        payload: {
          userId: user.id,
          email: user.email,
          name: user.name,
          businessId,
        },
      });

      await this.outboxService.enqueue(manager, {
        eventType: EventNames.AUTH_MEMBERSHIP_CREATED,
        aggregateType: "memberships",
        aggregateId: membership.id,
        payload: {
          membershipId: membership.id,
          userId: user.id,
          businessId,
          role: membership.role,
        },
      });

      return {
        ...toSafeUser(user),
        membershipId: membership.id,
        role: membership.role,
      };
    });
  }

  /**
   * Actualiza datos de un usuario (nombre, email, telefono, avatar).
   * Verifica que el usuario pertenezca al negocio.
   */
  async updateStaff(
    userId: string,
    businessId: string,
    dto: UpdateStaffDto
  ): Promise<SafeUser> {
    const membership = await this.membershipRepository.findOne({
      where: { userId, businessId, active: true },
    });
    if (!membership) {
      throw new NotFoundException("Usuario no encontrado en este negocio");
    }

    // El dueño del negocio no se edita desde la gestión de staff: cambiarle el
    // correo permitiría tomar su cuenta vía «olvidé mi contraseña».
    if (membership.role === Role.OWNER) {
      throw new ForbiddenException(
        "No se puede editar la cuenta del dueno del negocio"
      );
    }

    const actual = await this.userRepository.findOne({ where: { id: userId } });
    if (!actual) {
      throw new NotFoundException("Usuario no encontrado");
    }

    // La cuenta es global. Si su titular trabaja también en otro negocio, o es
    // dueño de alguno, un admin de este no la toca: cambiarle el correo le
    // daría la cuenta entera vía «olvidé mi contraseña».
    await this.exigirCuentaSoloDeEsteNegocio(userId, businessId);

    const emailCambia = dto.email !== undefined && dto.email !== actual.email;
    if (emailCambia) {
      const existing = await this.userRepository.findOne({
        where: { email: dto.email },
      });
      if (existing && existing.id !== userId) {
        throw new ConflictException("El email ya esta en uso por otro usuario");
      }
    }

    const updateData: Partial<User> = {};
    if (dto.name !== undefined) updateData.name = dto.name;
    if (dto.email !== undefined) updateData.email = dto.email;
    if (dto.phone !== undefined) updateData.phone = dto.phone;
    if (dto.avatar !== undefined) updateData.avatar = dto.avatar;
    // El correo es la identidad para entrar y para recuperar la cuenta: al
    // cambiarlo hay que confirmarlo de nuevo, así que la cuenta queda sin
    // verificar y el titular debe probar que controla la dirección nueva.
    if (emailCambia) updateData.emailVerified = false;

    if (Object.keys(updateData).length === 0) {
      return toSafeUser(actual);
    }

    const guardado = await this.dataSource.transaction(async (manager) => {
      const userRepo = manager.getRepository(User);
      await userRepo.update(userId, updateData);

      await this.logAction(
        userId,
        "STAFF_ACCOUNT_UPDATED",
        "users",
        userId,
        businessId,
        manager
      );

      const user = await userRepo.findOne({ where: { id: userId } });
      if (!user) {
        throw new NotFoundException("Usuario no encontrado");
      }
      return user;
    });

    if (emailCambia) {
      // Cierra las sesiones abiertas (el correo ya no vale para entrar) y manda
      // la verificación a la dirección nueva.
      await this.tokenVersionStore.bumpVersion(userId);
      await this.authService.resendVerification(guardado.email);
    }

    return toSafeUser(guardado);
  }

  /**
   * Rechaza editar una cuenta cuyo titular es dueño de algún negocio o tiene
   * otra membresía activa: lo que se cambiaría es suyo en todos ellos.
   */
  private async exigirCuentaSoloDeEsteNegocio(
    userId: string,
    businessId: string
  ): Promise<void> {
    const membresias = await this.membershipRepository.find({
      where: { userId, active: true },
    });
    if (membresias.some((m) => m.role === Role.OWNER)) {
      throw new ForbiddenException(
        "Es dueño de un negocio: solo él puede cambiar los datos de su cuenta"
      );
    }
    if (membresias.some((m) => m.businessId !== businessId)) {
      throw new ForbiddenException(
        "Trabaja también en otro negocio: solo él puede cambiar los datos de su cuenta"
      );
    }
  }

  /**
   * A petición de un admin, envía al miembro del staff un enlace para que sea él
   * quien restablezca su contraseña. El admin no la elige: así no puede tomar la
   * cuenta de otro cambiándole la clave. La contraseña solo cambia cuando el
   * titular canjea el enlace (ver AuthService.resetPassword).
   */
  async adminResetPassword(
    userId: string,
    businessId: string
  ): Promise<{ message: string }> {
    const membership = await this.membershipRepository.findOne({
      where: { userId, businessId, active: true },
    });
    if (!membership) {
      throw new NotFoundException("Usuario no encontrado en este negocio");
    }

    // El dueño del negocio no puede ser reseteado por un admin de menor rango.
    if (membership.role === Role.OWNER) {
      throw new ForbiddenException(
        "No se puede resetear la contrasena del dueno del negocio"
      );
    }

    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException("Usuario no encontrado");
    }

    await this.logAction(
      userId,
      "STAFF_PASSWORD_RESET_REQUESTED_BY_ADMIN",
      "users",
      userId,
      businessId
    );
    await this.authService.forgotPassword(user.email);

    return {
      message: "Se envió un enlace de restablecimiento al correo del usuario",
    };
  }

  /**
   * Activa o desactiva la membresía en este negocio. La cuenta es global y no
   * se toca: desactivarla sacaría a su titular de todos sus negocios, y
   * reactivarla desharía una baja hecha en otro. El perfil profesional del
   * core-service es independiente y tampoco se toca.
   */
  async toggleActive(
    userId: string,
    businessId: string,
    active: boolean
  ): Promise<{ message: string }> {
    const membership = await this.membershipRepository.findOne({
      where: { userId, businessId },
    });
    if (!membership) {
      throw new NotFoundException("Usuario no encontrado en este negocio");
    }

    if (!active && membership.role === Role.OWNER) {
      throw new ForbiddenException(
        "No se puede desactivar al dueno del negocio"
      );
    }

    await this.dataSource.transaction(async (manager) => {
      const userRepo = manager.getRepository(User);
      const membershipRepo = manager.getRepository(Membership);

      if (!active) {
        await membershipRepo.update(membership.id, { active: false });
        await this.logAction(
          userId,
          "STAFF_ACCOUNT_DEACTIVATED",
          "users",
          userId,
          businessId,
          manager
        );
      } else {
        await membershipRepo.update(membership.id, { active: true });
        // Una baja anterior desactivaba también la cuenta. Si esta es su única
        // membresía, esa baja solo pudo venir de aquí y se deshace con ella.
        const otras = await membershipRepo.count({
          where: { userId, id: Not(membership.id) },
        });
        if (otras === 0) await userRepo.update(userId, { active: true });
        await this.logAction(
          userId,
          "STAFF_ACCOUNT_ACTIVATED",
          "users",
          userId,
          businessId,
          manager
        );
      }
    });
    if (!active) {
      await this.tokenVersionStore.bumpVersion(userId);
    }

    return {
      message: active
        ? "Cuenta activada correctamente"
        : "Cuenta desactivada correctamente",
    };
  }

  /** Escribe una entrada de auditoría de usuarios, opcionalmente dentro de una transacción. */
  private async logAction(
    userId: string,
    action: string,
    entity: string,
    entityId: string,
    businessId: string | undefined,
    manager?: EntityManager
  ): Promise<void> {
    const repo = manager
      ? manager.getRepository(AuditLog)
      : this.auditLogRepository;
    const log = repo.create({
      userId,
      action,
      entity,
      entityId,
      changes: businessId ? { businessId } : undefined,
    });
    await repo.save(log);
  }
}

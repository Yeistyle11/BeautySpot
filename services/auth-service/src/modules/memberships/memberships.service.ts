import {
  ConflictException,
  Injectable,
  NotFoundException,
  ForbiddenException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, EntityManager, Not, IsNull, Repository } from "typeorm";
import { Membership } from "../../entities/membership.entity";
import { AuditLog } from "../../entities/audit-log.entity";
import { Role } from "@beautyspot/shared-types";
import {
  TokenVersionStore,
  OutboxService,
  esViolacionDeUnicidad,
} from "@beautyspot/nest-common";
import { EventNames } from "@beautyspot/event-types";
import { SafeUser, toSafeUser } from "../users/dto/user-response.dto";
import { puedeAsignarRol } from "./dto/membership.dto";

/** Usuario que ejecuta la acción; su rol y negocio determinan qué membresías puede tocar. */
export interface MembershipActor {
  userId: string;
  role: Role;
  businessId?: string;
}

/** Membresía con los datos del usuario ya despojados de la contraseña. */
export type MembershipWithSafeUser = Omit<Membership, "user" | "generateId"> & {
  user: SafeUser;
};

/**
 * Gestiona las membresías usuario–negocio (alta, cambio de rol, baja) aplicando
 * las reglas de permisos y revocando las sesiones del afectado cuando cambia su rol.
 */
@Injectable()
export class MembershipsService {
  constructor(
    @InjectRepository(Membership)
    private readonly membershipRepository: Repository<Membership>,
    @InjectRepository(AuditLog)
    private readonly auditLogRepository: Repository<AuditLog>,
    private readonly dataSource: DataSource,
    private readonly tokenVersionStore: TokenVersionStore,
    private readonly outboxService: OutboxService
  ) {}

  /**
   * Añade a un usuario a un negocio; rechaza si ya es miembro activo y
   * reactiva su membresía si fue dado de baja.
   * `requiereAceptacion` nace la membresía pendiente (`acceptedAt: null`): no
   * concede acceso hasta que el invitado la acepta. Es lo que usa la invitación
   * de un admin, para no vincular a nadie a un negocio sin su consentimiento. El
   * alta interna (el dueño al registrar su negocio) la deja aceptada de una vez.
   */
  async create(
    data: {
      userId: string;
      businessId: string;
      role: Role;
      invitedBy?: string;
    },
    actor?: MembershipActor,
    requiereAceptacion = false
  ): Promise<Membership> {
    // Sin actor es una llamada interna (alta del dueño al registrar el negocio):
    // de confianza. Con actor, un ADMIN no puede conceder el rol de dueño.
    if (actor && !puedeAsignarRol(actor.role, data.role)) {
      throw new ForbiddenException(
        "No tienes permiso para asignar el rol de dueño"
      );
    }

    try {
      return await this.dataSource.transaction((manager) =>
        this.crearOReactivar(manager, data, actor, requiereAceptacion)
      );
    } catch (error) {
      // Otra alta simultánea del mismo usuario en el mismo negocio ganó.
      if (esViolacionDeUnicidad(error)) {
        throw new ConflictException("El usuario ya es miembro de este negocio");
      }
      throw error;
    }
  }

  /**
   * Deja al usuario como miembro activo del negocio con ese rol, sin fallar si
   * ya lo es: el alta del dueño llega dos veces, por la llamada de core tras
   * confirmar el negocio y por su evento, y la segunda no hace nada.
   */
  async asegurar(data: {
    userId: string;
    businessId: string;
    role: Role;
    invitedBy?: string;
  }): Promise<Membership> {
    const viva = () =>
      this.membershipRepository.findOne({
        where: {
          userId: data.userId,
          businessId: data.businessId,
          active: true,
        },
      });

    const existente = await viva();
    if (existente) return existente;
    try {
      return await this.create(data);
    } catch (error) {
      // La otra vía la creó entre la lectura y el alta.
      const creada = await viva();
      if (creada) return creada;
      throw error;
    }
  }

  /**
   * Crea la membresía o, si el usuario fue dado de baja del negocio, reactiva
   * la anterior con el rol nuevo: la unicidad (usuario, negocio) cuenta también
   * las inactivas.
   */
  private async crearOReactivar(
    manager: EntityManager,
    data: {
      userId: string;
      businessId: string;
      role: Role;
      invitedBy?: string;
    },
    actor: MembershipActor | undefined,
    requiereAceptacion: boolean
  ): Promise<Membership> {
    const membershipRepo = manager.getRepository(Membership);
    const anterior = await membershipRepo.findOne({
      where: { userId: data.userId, businessId: data.businessId },
      lock: { mode: "pessimistic_write" },
    });
    if (anterior?.active) {
      throw new ForbiddenException("El usuario ya es miembro de este negocio");
    }

    const acceptedAt = requiereAceptacion ? null : new Date();
    const membership = anterior
      ? membershipRepo.merge(anterior, {
          role: data.role,
          invitedBy: data.invitedBy,
          active: true,
          acceptedAt,
        })
      : membershipRepo.create({ ...data, acceptedAt });
    const saved = await membershipRepo.save(membership);

    if (actor) {
      await this.logAction(
        actor.userId,
        "MEMBERSHIP_CREATED",
        data.businessId,
        {
          targetUserId: data.userId,
          role: data.role,
          reactivada: Boolean(anterior),
        },
        manager
      );
    }

    await this.outboxService.enqueue(manager, {
      eventType: EventNames.AUTH_MEMBERSHIP_CREATED,
      aggregateType: "memberships",
      aggregateId: saved.id,
      payload: {
        membershipId: saved.id,
        userId: data.userId,
        businessId: data.businessId,
        role: data.role,
        invitedBy: data.invitedBy,
      },
    });

    return saved;
  }

  /**
   * El invitado acepta su membresía. Solo puede aceptarla él mismo; aceptar es
   * lo que la vuelve efectiva (hasta entonces no aparece en su token). Es
   * idempotente: aceptar una ya aceptada no hace nada.
   */
  async accept(membershipId: string, userId: string): Promise<Membership> {
    const membership = await this.membershipRepository.findOne({
      where: { id: membershipId },
    });
    if (!membership || membership.userId !== userId) {
      throw new NotFoundException("Invitación no encontrada");
    }
    if (membership.acceptedAt) {
      return membership;
    }

    const aceptada = await this.dataSource.transaction(async (manager) => {
      const membershipRepo = manager.getRepository(Membership);
      membership.acceptedAt = new Date();
      const saved = await membershipRepo.save(membership);

      await this.logAction(
        userId,
        "MEMBERSHIP_ACCEPTED",
        membership.businessId,
        { membershipId, role: membership.role },
        manager
      );
      return saved;
    });

    // Su token actual no incluye este negocio; al subir la versión, el siguiente
    // refresco lo trae ya con la membresía aceptada.
    await this.tokenVersionStore.bumpVersion(userId);
    return aceptada;
  }

  /** Cambia el rol de una membresía; solo un Super Admin puede tocar al dueño. */
  async updateRole(
    membershipId: string,
    newRole: Role,
    actor: MembershipActor
  ): Promise<Membership> {
    const membership = await this.findForActor(membershipId, actor);

    if (membership.role === Role.OWNER && actor.role !== Role.SUPER_ADMIN) {
      throw new ForbiddenException(
        "Solo un Super Admin puede cambiar el rol del dueño"
      );
    }

    if (!puedeAsignarRol(actor.role, newRole)) {
      throw new ForbiddenException(
        "No tienes permiso para asignar el rol de dueño"
      );
    }

    const previousRole = membership.role;

    return this.dataSource.transaction(async (manager) => {
      const membershipRepo = manager.getRepository(Membership);
      membership.role = newRole;
      const updated = await membershipRepo.save(membership);

      await this.logAction(
        actor.userId,
        "MEMBERSHIP_ROLE_CHANGED",
        membership.businessId,
        {
          membershipId,
          targetUserId: membership.userId,
          previousRole,
          newRole,
        },
        manager
      );
      await this.outboxService.enqueue(manager, {
        eventType: EventNames.AUTH_MEMBERSHIP_ROLE_CHANGED,
        aggregateType: "memberships",
        aggregateId: membershipId,
        payload: {
          membershipId,
          userId: membership.userId,
          businessId: membership.businessId,
          previousRole,
          newRole,
        },
      });

      await this.tokenVersionStore.bumpVersion(membership.userId);
      return updated;
    });
  }

  /** Desactiva una membresía (baja lógica); no se permite dar de baja al dueño. */
  async deactivate(
    membershipId: string,
    actor: MembershipActor
  ): Promise<void> {
    const membership = await this.findForActor(membershipId, actor);

    if (membership.role === Role.OWNER) {
      throw new ForbiddenException(
        "No se puede desactivar al dueño del negocio"
      );
    }

    return this.dataSource.transaction(async (manager) => {
      const membershipRepo = manager.getRepository(Membership);
      await membershipRepo.update(membershipId, { active: false });

      await this.logAction(
        actor.userId,
        "MEMBERSHIP_DEACTIVATED",
        membership.businessId,
        {
          membershipId,
          targetUserId: membership.userId,
          role: membership.role,
        },
        manager
      );
      await this.tokenVersionStore.bumpVersion(membership.userId);
    });
  }

  /** Busca la membresía activa de un usuario en un negocio concreto. */
  async findByUserAndBusiness(
    userId: string,
    businessId: string
  ): Promise<Membership | null> {
    return this.membershipRepository.findOne({
      where: { userId, businessId, active: true },
    });
  }

  /** Lista los miembros activos de un negocio; exige que el actor pertenezca a él (salvo Super Admin). */
  async findByBusiness(
    businessId: string,
    actor?: MembershipActor
  ): Promise<MembershipWithSafeUser[]> {
    if (actor && actor.role !== Role.SUPER_ADMIN) {
      // El rol del token solo vale para el negocio activo.
      const belongs =
        actor.businessId === businessId &&
        (await this.findByUserAndBusiness(actor.userId, businessId));
      if (!belongs) {
        throw new ForbiddenException(
          "No tienes acceso a las membresías de este negocio"
        );
      }
    }
    // Solo miembros que ya aceptaron: una invitación pendiente no forma parte
    // del equipo (no debe recibir sus avisos ni contar como staff).
    const memberships = await this.membershipRepository.find({
      where: { businessId, active: true, acceptedAt: Not(IsNull()) },
      relations: ["user"],
    });
    return memberships.map((membership) => ({
      ...membership,
      user: toSafeUser(membership.user),
    }));
  }

  /** Carga una membresía restringiéndola al negocio del actor (salvo Super Admin). */
  private async findForActor(
    membershipId: string,
    actor: MembershipActor
  ): Promise<Membership> {
    const where =
      actor.role === Role.SUPER_ADMIN
        ? { id: membershipId }
        : { id: membershipId, businessId: actor.businessId };

    const membership = await this.membershipRepository.findOne({ where });
    if (!membership) {
      throw new NotFoundException("Membresía no encontrada");
    }
    return membership;
  }

  /** Escribe una entrada de auditoría de membresías, opcionalmente dentro de una transacción. */
  private async logAction(
    userId: string,
    action: string,
    businessId: string,
    changes: Record<string, unknown>,
    manager?: EntityManager
  ): Promise<void> {
    const repo = manager
      ? manager.getRepository(AuditLog)
      : this.auditLogRepository;
    const log = repo.create({
      userId,
      action,
      entity: "memberships",
      changes: { businessId, ...changes },
    });
    await repo.save(log);
  }
}

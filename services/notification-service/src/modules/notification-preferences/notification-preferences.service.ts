import { randomUUID } from "crypto";
import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { NotificationPreferenceEntity } from "./notification-preference.entity";

/** Gestiona las preferencias de notificación por usuario (qué tipos recibir y por qué canal). */
@Injectable()
export class NotificationPreferencesService {
  constructor(
    @InjectRepository(NotificationPreferenceEntity)
    private readonly repo: Repository<NotificationPreferenceEntity>
  ) {}

  /** Devuelve todas las preferencias del usuario en el negocio. */
  async findByUser(
    userId: string,
    businessId: string
  ): Promise<NotificationPreferenceEntity[]> {
    return this.repo.find({ where: { userId, businessId } });
  }

  /**
   * Crea o actualiza la preferencia de un tipo+canal para el usuario en una
   * sola sentencia, así dos guardados simultáneos no crean dos filas.
   */
  async upsert(data: {
    businessId: string;
    userId: string;
    type: string;
    channel: string;
    enabled: boolean;
  }): Promise<NotificationPreferenceEntity> {
    const [fila] = (await this.repo.query(
      `INSERT INTO "notification_preferences"
         ("id", "business_id", "user_id", "type", "channel", "enabled")
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT ("business_id", "user_id", "type", "channel")
       DO UPDATE SET "enabled" = EXCLUDED."enabled", "updated_at" = now()
       RETURNING "id"`,
      [
        randomUUID(),
        data.businessId,
        data.userId,
        data.type,
        data.channel,
        data.enabled,
      ]
    )) as { id: string }[];

    return this.repo.findOneByOrFail({ id: fila.id });
  }

  /** Indica si el usuario acepta ese tipo+canal; por defecto true si no hay preferencia. */
  async isNotificationEnabled(
    userId: string,
    businessId: string,
    type: string,
    channel: string
  ): Promise<boolean> {
    const pref = await this.repo.findOne({
      where: { userId, businessId, type, channel },
    });
    return pref ? pref.enabled : true;
  }
}

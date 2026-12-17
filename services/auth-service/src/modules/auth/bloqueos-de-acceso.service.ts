import { Injectable } from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import {
  BLOQUEO_BASE_MINUTOS,
  BLOQUEO_MAXIMO_MINUTOS,
  HORAS_ENTRE_AVISOS_DE_BLOQUEO,
  MAX_INTENTOS_FALLIDOS,
  MAX_INTENTOS_FALLIDOS_CUENTA,
} from "@beautyspot/shared-constants";
import { EventNames } from "@beautyspot/event-types";
import { OutboxService } from "@beautyspot/nest-common";
import { User } from "../../entities/user.entity";

/** Qué bloqueó un fallo: el acceso desde esa IP o la cuenta entera. */
export type MotivoDeBloqueo = "ip" | "cuenta";

/** Contadores de fallos tal como quedan tras sumar uno. */
interface Contadores {
  fallos: number;
  bloqueos: number;
}

/** Espera del bloqueo número `bloqueos`: dobla la anterior hasta el tope. */
export function minutosDeBloqueo(bloqueos: number): number {
  return Math.min(
    BLOQUEO_BASE_MINUTOS * 2 ** (bloqueos - 1),
    BLOQUEO_MAXIMO_MINUTOS
  );
}

/**
 * Cuenta los fallos de contraseña y decide los bloqueos. Hay dos contadores:
 * el de la cuenta desde cada IP (`bloqueos_de_acceso`), que bloquea a quien
 * falla sin dejar fuera al titular, y el de la cuenta entera (`users`), con un
 * umbral mucho más alto, que frena un ataque repartido entre muchas IP.
 *
 * Cada suma y cada bloqueo es una sola sentencia condicionada: de muchos
 * intentos simultáneos, todos cuentan y solo uno escribe el bloqueo.
 */
@Injectable()
export class BloqueosDeAccesoService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly outbox: OutboxService
  ) {}

  /** Hasta cuándo no puede entrar la cuenta desde esa IP; `null` si puede. */
  async bloqueoVigente(user: User, ip: string): Promise<Date | null> {
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      return user.lockedUntil;
    }
    const [fila] = (await this.dataSource.query(
      `SELECT "bloqueado_hasta" FROM "bloqueos_de_acceso"
       WHERE "user_id" = $1 AND "ip" = $2 AND "bloqueado_hasta" > now()`,
      [user.id, ip]
    )) as { bloqueado_hasta: Date | string }[];
    return fila ? new Date(fila.bloqueado_hasta) : null;
  }

  /**
   * Suma un fallo a los dos contadores y bloquea el que llegue a su máximo.
   * Devuelve qué se bloqueó, para dejarlo en la auditoría.
   */
  async anotarFallo(user: User, ip: string): Promise<MotivoDeBloqueo[]> {
    const bloqueados: MotivoDeBloqueo[] = [];

    const desdeLaIp = await this.sumarDesdeLaIp(user.id, ip);
    if (desdeLaIp && desdeLaIp.fallos >= MAX_INTENTOS_FALLIDOS) {
      const hasta = await this.bloquearLaIp(
        user.id,
        ip,
        desdeLaIp.bloqueos + 1
      );
      if (hasta) {
        bloqueados.push("ip");
        await this.avisar(user, hasta, "ip");
      }
    }

    const deLaCuenta = await this.sumarDeLaCuenta(user.id);
    if (deLaCuenta && deLaCuenta.fallos >= MAX_INTENTOS_FALLIDOS_CUENTA) {
      const hasta = await this.bloquearLaCuenta(
        user.id,
        deLaCuenta.bloqueos + 1
      );
      if (hasta) {
        bloqueados.push("cuenta");
        await this.avisar(user, hasta, "cuenta");
      }
    }

    return bloqueados;
  }

  /** Tras un acceso correcto: se olvidan los fallos de esa IP y de la cuenta. */
  async limpiarTrasAcceso(user: User, ip: string): Promise<void> {
    await this.dataSource.query(
      `DELETE FROM "bloqueos_de_acceso" WHERE "user_id" = $1 AND "ip" = $2`,
      [user.id, ip]
    );
    if (user.failedLoginAttempts === 0 && user.lockoutCount === 0) return;
    await this.dataSource.getRepository(User).update(user.id, {
      failedLoginAttempts: 0,
      lockoutCount: 0,
      lockedUntil: null,
    });
  }

  /**
   * Levanta todos los bloqueos de la cuenta, desde cualquier IP. Es lo que hace
   * recuperar la contraseña: demuestra tener el buzón, que es la salida de un
   * bloqueo provocado por otro.
   */
  async levantarTodos(manager: EntityManager, userId: string): Promise<void> {
    await manager.query(
      `DELETE FROM "bloqueos_de_acceso" WHERE "user_id" = $1`,
      [userId]
    );
    await manager.getRepository(User).update(userId, {
      failedLoginAttempts: 0,
      lockoutCount: 0,
      lockedUntil: null,
    });
  }

  // Mientras dura un bloqueo no se suman fallos: si no, quien prueba a ciegas
  // lo mantendría para siempre.
  private async sumarDesdeLaIp(
    userId: string,
    ip: string
  ): Promise<Contadores | undefined> {
    const [fila] = (await this.dataSource.query(
      `INSERT INTO "bloqueos_de_acceso" AS b ("user_id", "ip", "fallos")
       VALUES ($1, $2, 1)
       ON CONFLICT ("user_id", "ip") DO UPDATE
         SET "fallos" = b."fallos" + 1, "updated_at" = now()
         WHERE b."bloqueado_hasta" IS NULL OR b."bloqueado_hasta" <= now()
       RETURNING "fallos", "bloqueos"`,
      [userId, ip]
    )) as Contadores[];
    return fila;
  }

  private async bloquearLaIp(
    userId: string,
    ip: string,
    bloqueos: number
  ): Promise<Date | null> {
    const [fila] = (await this.dataSource.query(
      `WITH bloqueo AS (
         UPDATE "bloqueos_de_acceso"
         SET "fallos" = 0, "bloqueos" = $3,
             "bloqueado_hasta" = now() + make_interval(mins => $4::int),
             "updated_at" = now()
         WHERE "user_id" = $1 AND "ip" = $2 AND "fallos" >= $5
         RETURNING "bloqueado_hasta" AS hasta
       ) SELECT * FROM bloqueo`,
      [userId, ip, bloqueos, minutosDeBloqueo(bloqueos), MAX_INTENTOS_FALLIDOS]
    )) as { hasta: Date | string }[];
    return fila ? new Date(fila.hasta) : null;
  }

  private async sumarDeLaCuenta(
    userId: string
  ): Promise<Contadores | undefined> {
    const [fila] = (await this.dataSource.query(
      `WITH suma AS (
         UPDATE "users" SET "failed_login_attempts" = "failed_login_attempts" + 1
         WHERE "id" = $1 AND ("locked_until" IS NULL OR "locked_until" <= now())
         RETURNING "failed_login_attempts" AS fallos, "lockout_count" AS bloqueos
       ) SELECT * FROM suma`,
      [userId]
    )) as Contadores[];
    return fila;
  }

  private async bloquearLaCuenta(
    userId: string,
    bloqueos: number
  ): Promise<Date | null> {
    const [fila] = (await this.dataSource.query(
      `WITH bloqueo AS (
         UPDATE "users"
         SET "failed_login_attempts" = 0, "lockout_count" = $2,
             "locked_until" = now() + make_interval(mins => $3::int)
         WHERE "id" = $1 AND "failed_login_attempts" >= $4
         RETURNING "locked_until" AS hasta
       ) SELECT * FROM bloqueo`,
      [
        userId,
        bloqueos,
        minutosDeBloqueo(bloqueos),
        MAX_INTENTOS_FALLIDOS_CUENTA,
      ]
    )) as { hasta: Date | string }[];
    return fila ? new Date(fila.hasta) : null;
  }

  /**
   * Avisa al titular de que se bloqueó el acceso, a lo sumo una vez por
   * intervalo: quien insiste desde muchas IP no le llena el buzón.
   */
  private async avisar(
    user: User,
    hasta: Date,
    motivo: MotivoDeBloqueo
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const marcados = (await manager.query(
        `WITH aviso AS (
           UPDATE "users" SET "ultimo_aviso_de_bloqueo" = now()
           WHERE "id" = $1 AND ("ultimo_aviso_de_bloqueo" IS NULL
             OR "ultimo_aviso_de_bloqueo" <= now() - make_interval(hours => $2::int))
           RETURNING "id"
         ) SELECT * FROM aviso`,
        [user.id, HORAS_ENTRE_AVISOS_DE_BLOQUEO]
      )) as unknown[];
      if (marcados.length === 0) return;

      await this.outbox.enqueue(manager, {
        eventType: EventNames.AUTH_CUENTA_BLOQUEADA,
        aggregateType: "users",
        aggregateId: user.id,
        payload: {
          userId: user.id,
          email: user.email,
          name: user.name,
          hasta: hasta.toISOString(),
          motivo,
        },
      });
    });
  }
}

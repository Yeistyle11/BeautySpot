import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { AppointmentStatus } from "@beautyspot/shared-types";
import type { ServicioDeLaCita } from "@beautyspot/event-types";
import { FichasDelUsuarioService } from "@beautyspot/nest-common";
import { Appointment } from "../../entities/appointment.entity";
import { serviciosDelEvento } from "../../common/servicios-del-evento";

/**
 * Fichas como mucho que se devuelven al preguntar a quien ha atendido un
 * profesional.
 */
const TOPE_DE_CLIENTES_POR_PROFESIONAL = 500;

/**
 * Lo que otros servicios preguntan a booking sobre sus citas por las rutas
 * `internal/appointments`: core (historial y clientes de un profesional),
 * payment (datos de cobro) y marketplace (si una cita se puede reseñar).
 * Solo lee; la agenda la gestiona `AppointmentsService`.
 */
@Injectable()
export class ContratosInternosDeCitasService {
  constructor(
    @InjectRepository(Appointment)
    private readonly apptRepo: Repository<Appointment>,
    private readonly fichas: FichasDelUsuarioService
  ) {}

  /**
   * Cuenta las citas de un profesional, totales y atendidas; lo consulta core
   * para decidir si puede eliminarlo o solo inactivarlo.
   */
  async professionalHasHistory(
    professionalId: string,
    businessId: string
  ): Promise<{
    hasHistory: boolean;
    totalAppointments: number;
    completedAppointments: number;
  }> {
    const totalAppointments = await this.apptRepo.count({
      where: { professionalId, businessId },
    });

    const completedAppointments = await this.apptRepo.count({
      where: {
        professionalId,
        businessId,
        status: AppointmentStatus.COMPLETED,
      },
    });

    return {
      hasHistory: totalAppointments > 0,
      totalAppointments,
      completedAppointments,
    };
  }

  /**
   * Fichas que ha atendido un profesional en el negocio, de la mas reciente a
   * la mas antigua, contando todas las citas menos las canceladas.
   */
  async clientIdsAtendidosPor(
    professionalId: string,
    businessId: string,
    tope = TOPE_DE_CLIENTES_POR_PROFESIONAL
  ): Promise<{ clientIds: string[]; truncado: boolean }> {
    // Agrupa en vez de DISTINCT para poder ordenar por la cita mas reciente,
    // y pide una de mas para saber si hubo corte.
    const filas = await this.apptRepo
      .createQueryBuilder("a")
      .select("a.client_id", "clientId")
      .where("a.professional_id = :professionalId", { professionalId })
      .andWhere("a.business_id = :businessId", { businessId })
      .andWhere("a.status != :cancelada", {
        cancelada: AppointmentStatus.CANCELLED,
      })
      .groupBy("a.client_id")
      .orderBy("MAX(a.date)", "DESC")
      .limit(tope + 1)
      .getRawMany<{ clientId: string }>();

    return {
      clientIds: filas.slice(0, tope).map((f) => f.clientId),
      truncado: filas.length > tope,
    };
  }

  /**
   * Importe, estado y cliente de una cita del negocio, o `null` si no existe o
   * es de otro. Lo consulta payment para contrastar el cobro.
   */
  async datosDeCobro(
    appointmentId: string,
    businessId: string
  ): Promise<{
    clientId: string;
    totalAmount: number;
    status: AppointmentStatus;
    services: ServicioDeLaCita[];
  } | null> {
    const cita = await this.apptRepo.findOne({
      where: { id: appointmentId, businessId },
      // Los servicios viajan con el cobro para que el recibo diga qué se pagó:
      // payment no guarda el detalle, solo el importe.
      relations: { appointmentServices: true },
    });
    if (!cita) return null;

    return {
      clientId: cita.clientId,
      totalAmount: Number(cita.totalAmount),
      status: cita.status,
      services: serviciosDelEvento(cita.appointmentServices),
    };
  }

  /**
   * Indica si un usuario puede resenar una cita, y devuelve a quien y que se
   * atendio.
   */
  async citaReseñablePor(
    appointmentId: string,
    userId: string,
    businessId: string
  ): Promise<{
    resenable: boolean;
    professionalId?: string;
    servicios?: string[];
  }> {
    const cita = await this.apptRepo.findOne({
      where: { id: appointmentId, businessId },
      relations: { appointmentServices: true },
    });
    if (!cita || cita.status !== AppointmentStatus.COMPLETED) {
      return { resenable: false };
    }

    const fichas = await this.fichas.de(userId);
    if (!fichas.includes(cita.clientId)) return { resenable: false };

    return {
      resenable: true,
      professionalId: cita.professionalId,
      servicios: cita.appointmentServices.map((s) => s.serviceName),
    };
  }
}

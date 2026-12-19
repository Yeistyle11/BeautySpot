import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import { InjectRepository, InjectDataSource } from "@nestjs/typeorm";
import {
  Repository,
  DataSource,
  EntityManager,
  ILike,
  In,
  LessThan,
  type FindOptionsWhere,
} from "typeorm";
import { Appointment } from "../../entities/appointment.entity";
import { AppointmentServiceEntity } from "../../entities/appointment-service.entity";
import {
  AppointmentStatus,
  CancelReason,
  IPaginatedResponse,
} from "@beautyspot/shared-types";
import {
  AppointmentCreatedPayload,
  EventNames,
  ServicioDeLaCita,
} from "@beautyspot/event-types";
import {
  exigirClienteDelNegocio,
  FichasDelUsuarioService,
  InternalHttpClient,
  OutboxService,
  RedisCacheService,
  exigirTiempoRestante,
  ZonaDelNegocioService,
} from "@beautyspot/nest-common";
import {
  metadataDePaginacion,
  paginate,
  PaginateParams,
} from "@beautyspot/database";
import { serviciosDelEvento } from "../../common/servicios-del-evento";
import { AvailabilityQueryService } from "./availability-query.service";
import { PoliticaDeReservaService } from "./politica-de-reserva.service";
import { tomarAgendas } from "./candado-de-agenda";
import { PROPORCION_PUNTOS_FIDELIDAD } from "@beautyspot/shared-constants";

/** Lo que se guardan las sedes de un negocio. */
const TTL_SEDES = 300;
import {
  ahoraEnLaZona,
  calculateEndTime,
  diaDeLaSemana,
  escapeLikePattern,
  esInstantePasadoEn,
  fechaDeHoyEn,
  duracionDeCliente,
  finDeOcupacion,
  horaDeReloj,
  repartoPorProfesional,
  instanteDe,
  type OcupacionDeProfesional,
} from "@beautyspot/shared-utils";

/**
 * Fichas como mucho que se devuelven al preguntar a quien ha atendido un
 * profesional.
 */
const TOPE_DE_CLIENTES_POR_PROFESIONAL = 500;

/** Estados desde los que se puede mover una cita. */
const ESTADOS_REAGENDABLES: AppointmentStatus[] = [
  AppointmentStatus.PENDING,
  AppointmentStatus.CONFIRMED,
];

/**
 * Estados desde los que todavía se puede cancelar. Los demás son finales: una
 * cita atendida, ya cancelada o marcada como plantón no se deshace cancelándola
 * después, y el contador de plantones de la ficha se queda como está.
 */
/** La pendiente entra: una cita vencida sin confirmar también se atiende. */
const ESTADOS_COMPLETABLES: AppointmentStatus[] = [
  AppointmentStatus.PENDING,
  AppointmentStatus.CONFIRMED,
  AppointmentStatus.IN_PROGRESS,
];

const ESTADOS_DE_NO_ASISTENCIA: AppointmentStatus[] = [
  AppointmentStatus.PENDING,
  AppointmentStatus.CONFIRMED,
];

const ESTADOS_CANCELABLES: AppointmentStatus[] = [
  AppointmentStatus.PENDING,
  AppointmentStatus.CONFIRMED,
  AppointmentStatus.IN_PROGRESS,
];

/** Servicio tal y como lo devuelve el catálogo del core-service. */
interface ServicioResuelto {
  id: string;
  name: string;
  price: number;
  duration: number;
  procesadoDesde: number | null;
  procesadoMinutos: number | null;
  bufferDespues: number;
}

/** Servicio ya colocado en la cita: con su posición y con quién lo atiende. */
interface LineaDeCita extends ServicioResuelto {
  orden: number;
  professionalId: string | null;
}

/**
 * Cuerpo comun de los eventos de una cita: los seis describen la misma cita y
 * se arma en un solo sitio. `cambios` lleva lo que el evento sabe mejor que la
 * fila, como la fecha nueva de un reagendado, que todavia no esta escrita.
 */
/**
 * Cambia la cita solo si sigue en uno de los estados `desde`. El estado va en el
 * WHERE: dos cambios a la vez (un doble clic, cancelar y completar) se
 * serializan en el bloqueo de la fila y el segundo no encuentra nada que
 * cambiar. Entonces responde 409 y quien llama no encola su evento.
 */
async function transicionar(
  manager: EntityManager,
  id: string,
  businessId: string,
  desde: AppointmentStatus[],
  cambios: Partial<Appointment>
): Promise<void> {
  const { affected } = await manager.update(
    Appointment,
    { id, businessId, status: In(desde) },
    cambios
  );
  if (!affected) {
    throw new ConflictException(
      "La cita cambió mientras tanto: recarga y vuelve a intentarlo"
    );
  }
}

function cuerpoDeCita(
  appt: Appointment,
  businessId: string,
  cambios: Partial<AppointmentCreatedPayload> = {}
): AppointmentCreatedPayload {
  return {
    appointmentId: appt.id,
    businessId,
    branchId: appt.branchId,
    clientId: appt.clientId,
    professionalId: appt.professionalId,
    date: appt.date,
    startTime: appt.startTime,
    endTime: appt.endTime,
    ocupadoHasta: appt.ocupadoHasta ?? undefined,
    totalAmount: appt.totalAmount,
    services: serviciosDelEvento(appt.appointmentServices),
    ...cambios,
  };
}

/**
 * Orquesta el ciclo de vida de las citas, evita el doble-booking tomando la
 * agenda de cada profesional en la transacción que guarda y publica cada
 * cambio por el Outbox.
 */
@Injectable()
export class AppointmentsService {
  constructor(
    @InjectRepository(Appointment)
    private readonly apptRepo: Repository<Appointment>,
    @InjectDataSource() private dataSource: DataSource,
    private readonly outbox: OutboxService,
    private readonly http: InternalHttpClient,
    private readonly disponibilidad: AvailabilityQueryService,
    private readonly zonas: ZonaDelNegocioService,
    private readonly cache: RedisCacheService,
    private readonly politica: PoliticaDeReservaService,
    private readonly fichas: FichasDelUsuarioService
  ) {}

  /** Indica si a la cita le falta menos de la antelación mínima. */
  private async faltaMenosDeLoMinimo(
    businessId: string,
    appt: Pick<Appointment, "date" | "startTime">
  ): Promise<boolean> {
    const [zona, minimas] = await Promise.all([
      this.zonas.de(businessId),
      this.politica.horasMinimasDeCancelacion(businessId),
    ]);
    const inicio = instanteDe(zona, appt.date, appt.startTime);
    const horasQueFaltan = (inicio.getTime() - Date.now()) / (1000 * 60 * 60);

    return horasQueFaltan < minimas;
  }

  /**
   * Precio y duracion que el catalogo del core-service aplica a estos
   * servicios para este profesional; si no responde, la reserva falla.
   */
  private async resolverServicios(
    businessId: string,
    ids: string[],
    professionalId?: string
  ): Promise<ServicioResuelto[]> {
    const servicios = await this.http.enviar<ServicioResuelto[]>(
      "core",
      "/internal/services/resolve",
      { businessId, ids, professionalId }
    );

    if (!Array.isArray(servicios) || servicios.length === 0) {
      throw new BadRequestException(
        "No se pudieron resolver los servicios de la cita"
      );
    }

    return servicios;
  }

  /**
   * Resuelve cada servicio con la tarifa del profesional que lo atiende y
   * devuelve las líneas en el orden pedido.
   */
  private async lineasDeLaCita(
    businessId: string,
    serviceIds: string[],
    titular: string,
    asignaciones: Map<string, string>
  ): Promise<LineaDeCita[]> {
    const ajeno = [...asignaciones.keys()].find(
      (id) => !serviceIds.includes(id)
    );
    if (ajeno) {
      throw new BadRequestException(
        "Se asigno un profesional a un servicio que no esta en la cita"
      );
    }

    const porProfesional = new Map<string, string[]>();
    for (const serviceId of serviceIds) {
      const profesional = asignaciones.get(serviceId) ?? titular;
      const suyos = porProfesional.get(profesional) ?? [];
      suyos.push(serviceId);
      porProfesional.set(profesional, suyos);
    }

    // Una llamada por profesional, porque el precio y la duracion dependen de
    // quien atiende, pero todas a la vez y no en serie.
    const porProfesionalResueltos = await Promise.all(
      [...porProfesional].map(([profesional, ids]) =>
        this.resolverServicios(businessId, ids, profesional)
      )
    );

    const resueltos = new Map<string, ServicioResuelto>();
    for (const servicio of porProfesionalResueltos.flat()) {
      resueltos.set(servicio.id, servicio);
    }

    return serviceIds.map((serviceId, orden) => {
      const servicio = resueltos.get(serviceId);
      if (!servicio) {
        throw new BadRequestException(
          "No se pudieron resolver los servicios de la cita"
        );
      }
      const asignado = asignaciones.get(serviceId);
      return {
        ...servicio,
        orden,
        professionalId: asignado && asignado !== titular ? asignado : null,
      };
    });
  }

  /**
   * Comprueba que la sede indicada sea una sede activa del negocio. Las sedes
   * se cachean unos minutos; nada de lo que se congela en la cita se cachea.
   */
  private async validarSede(
    businessId: string,
    branchId?: string
  ): Promise<void> {
    if (!branchId) return;

    const sedes = await this.cache.remember(
      `sedes:negocio:${businessId}`,
      TTL_SEDES,
      () =>
        this.http.pedir<{ id: string }[]>(
          "core",
          `/internal/branches?businessId=${businessId}`
        )
    );

    if (!Array.isArray(sedes) || !sedes.some((s) => s.id === branchId)) {
      throw new BadRequestException("La sede indicada no es de este negocio");
    }
  }

  /** Crea una cita comprobando que la franja siga libre. */
  async create(
    businessId: string,
    data: {
      professionalId: string;
      clientId: string;
      serviceIds: string[];
      date: string;
      startTime: string;
      notes?: string;
      branchId?: string;
      createdBy?: string;
      /** Profesional propio de algunos servicios; el resto los hace el titular. */
      asignaciones?: { serviceId: string; professionalId: string }[];
    }
  ): Promise<Appointment> {
    await Promise.all([
      this.validarSede(businessId, data.branchId),
      exigirClienteDelNegocio(this.http, businessId, data.clientId),
    ]);
    // El orden es el que se pidió, y de él sale el reparto de la agenda.
    const lineas = await this.lineasDeLaCita(
      businessId,
      data.serviceIds,
      data.professionalId,
      new Map(
        (data.asignaciones ?? []).map((a) => [a.serviceId, a.professionalId])
      )
    );
    const totalAmount = lineas.reduce((sum, s) => sum + s.price, 0);
    const endTime = calculateEndTime(data.startTime, duracionDeCliente(lineas));
    const ocupadoHasta = finDeOcupacion(data.startTime, lineas);
    const reparto = repartoPorProfesional(
      data.startTime,
      endTime,
      lineas,
      data.professionalId
    );

    // Pasa el fin de la escala extendida ("24:30") a la hora del reloj
    // ("00:30"), que es lo que se guarda y se publica.
    const finGuardado = horaDeReloj(endTime);
    const ocupadoHastaGuardado = horaDeReloj(ocupadoHasta);

    const zona = await this.zonas.de(businessId);
    if (esInstantePasadoEn(zona, data.date, data.startTime)) {
      throw new BadRequestException(
        "No se puede agendar una cita en el pasado"
      );
    }

    // Pre-check rapido (UX): fast-fail en slots obviamente invalidos fuera
    // de transaccion. El check autoritativo corre dentro, con las agendas tomadas.
    const dayOfWeek = diaDeLaSemana(data.date);
    const available = await this.disponibilidad.franjaDentroDelHorario(
      businessId,
      data.date,
      dayOfWeek,
      reparto
    );
    if (!available) {
      throw new BadRequestException(
        "El horario seleccionado no está disponible"
      );
    }

    // Pre-check de conflicto (UX) fuera de la tx
    if (
      await this.disponibilidad.hayConflicto(businessId, data.date, reparto)
    ) {
      throw new BadRequestException("Ya existe una cita en ese horario");
    }

    // No guarda la cita si la petición ya venció.
    exigirTiempoRestante();

    // Con las agendas de sus profesionales tomadas, se repiten la comprobación
    // de solapes y la de bloqueos: nadie puede reservar ni bloquear a esos
    // profesionales hasta que esta transacción termine.
    const appointment = await this.dataSource.transaction(async (manager) => {
      await tomarAgendas(
        manager,
        businessId,
        reparto.map((o) => o.professionalId)
      );
      await this.exigirAgendaLibre(manager, businessId, data.date, reparto);

      const created = manager.create(Appointment, {
        businessId,
        branchId: data.branchId,
        clientId: data.clientId,
        professionalId: data.professionalId,
        date: data.date,
        startTime: data.startTime,
        endTime: finGuardado,
        ocupadoHasta: ocupadoHastaGuardado,
        totalAmount,
        notes: data.notes,
        createdBy: data.createdBy,
      });
      const saved = await manager.save(Appointment, created);

      // Se congela el precio y el nombre del momento de la reserva: si el
      // negocio cambia la tarifa mañana, esta cita conserva la suya.
      const apptServices = lineas.map((s) =>
        manager.create(AppointmentServiceEntity, {
          appointmentId: saved.id,
          serviceId: s.id,
          serviceName: s.name,
          price: s.price,
          duration: s.duration,
          orden: s.orden,
          procesadoDesde: s.procesadoDesde,
          procesadoMinutos: s.procesadoMinutos,
          bufferDespues: s.bufferDespues,
          professionalId: s.professionalId,
        })
      );
      await manager.save(AppointmentServiceEntity, apptServices);

      // El evento se persiste en la misma transaccion que la cita; el
      // OutboxRelayWorker lo publica tras el commit.
      await this.outbox.enqueue(manager, {
        eventType: EventNames.BOOKING_APPOINTMENT_CREATED,
        aggregateType: "appointment",
        aggregateId: saved.id,
        payload: {
          ...cuerpoDeCita(saved, businessId, {
            services: serviciosDelEvento(apptServices),
          }),
        },
      });

      const result = await manager.findOne(Appointment, {
        where: { id: saved.id },
        relations: ["appointmentServices"],
      });
      return result!;
    });

    return appointment;
  }

  /**
   * Registra un walk-in: entró sin cita, se atendió y se anota después. No pasa
   * por disponibilidad ni por solapes, nace atendida y publica los eventos de
   * una cita completada. Solo admite una hora ya pasada del día en curso.
   */
  async registrarWalkIn(
    businessId: string,
    data: {
      professionalId: string;
      clientId: string;
      serviceIds: string[];
      startTime: string;
      notes?: string;
      branchId?: string;
      createdBy?: string;
      asignaciones?: { serviceId: string; professionalId: string }[];
    }
  ): Promise<Appointment> {
    await Promise.all([
      this.validarSede(businessId, data.branchId),
      exigirClienteDelNegocio(this.http, businessId, data.clientId),
    ]);

    const zona = await this.zonas.de(businessId);
    const date = fechaDeHoyEn(zona);
    if (!esInstantePasadoEn(zona, date, data.startTime)) {
      throw new BadRequestException(
        "Un walk-in se registra después de atenderlo: esa hora aún no ha llegado"
      );
    }

    const lineas = await this.lineasDeLaCita(
      businessId,
      data.serviceIds,
      data.professionalId,
      new Map(
        (data.asignaciones ?? []).map((a) => [a.serviceId, a.professionalId])
      )
    );
    const totalAmount = lineas.reduce((sum, s) => sum + s.price, 0);
    const endTime = calculateEndTime(data.startTime, duracionDeCliente(lineas));
    const ocupadoHasta = finDeOcupacion(data.startTime, lineas);
    const pointsEarned = Math.round(totalAmount * PROPORCION_PUNTOS_FIDELIDAD);

    const appointment = await this.dataSource.transaction(async (manager) => {
      const created = manager.create(Appointment, {
        businessId,
        branchId: data.branchId,
        clientId: data.clientId,
        professionalId: data.professionalId,
        date,
        startTime: data.startTime,
        endTime: horaDeReloj(endTime),
        ocupadoHasta: horaDeReloj(ocupadoHasta),
        totalAmount,
        notes: data.notes,
        createdBy: data.createdBy,
        status: AppointmentStatus.COMPLETED,
        // Se atendió a su hora, no cuando alguien tuvo tiempo de anotarlo.
        startedAt: instanteDe(zona, date, data.startTime),
        completedAt: new Date(),
        pointsEarned,
      });
      const saved = await manager.save(Appointment, created);

      const apptServices = lineas.map((linea) =>
        manager.create(AppointmentServiceEntity, {
          appointmentId: saved.id,
          serviceId: linea.id,
          serviceName: linea.name,
          price: linea.price,
          duration: linea.duration,
          orden: linea.orden,
          procesadoDesde: linea.procesadoDesde,
          procesadoMinutos: linea.procesadoMinutos,
          bufferDespues: linea.bufferDespues,
          professionalId: linea.professionalId,
        })
      );
      await manager.save(AppointmentServiceEntity, apptServices);

      const servicios = serviciosDelEvento(apptServices);
      // Los dos eventos: nace y se da por atendida en el mismo acto, y quien
      // escucha uno u otro tiene que ver lo mismo que en una cita normal.
      await this.outbox.enqueue(manager, {
        eventType: EventNames.BOOKING_APPOINTMENT_CREATED,
        aggregateType: "appointment",
        aggregateId: saved.id,
        payload: {
          ...cuerpoDeCita(saved, businessId, { services: servicios }),
        },
      });
      await this.outbox.enqueue(manager, {
        eventType: EventNames.BOOKING_APPOINTMENT_COMPLETED,
        aggregateType: "appointment",
        aggregateId: saved.id,
        payload: {
          ...cuerpoDeCita(saved, businessId, { services: servicios }),
          pointsEarned,
        },
      });

      const result = await manager.findOne(Appointment, {
        where: { id: saved.id },
        relations: ["appointmentServices"],
      });
      return result!;
    });

    return appointment;
  }

  async confirm(id: string, businessId: string): Promise<Appointment> {
    const appt = await this.findById(id, businessId);
    if (appt.status !== AppointmentStatus.PENDING) {
      throw new BadRequestException(
        `No se puede confirmar una cita en estado ${appt.status}`
      );
    }
    // Una cita que ya empezó se cierra como atendida o como no asistió.
    const zona = await this.zonas.de(businessId);
    if (esInstantePasadoEn(zona, appt.date, appt.startTime)) {
      throw new BadRequestException(
        "Esta cita ya pasó: márcala como atendida o como no asistió"
      );
    }
    await this.dataSource.transaction(async (manager) => {
      await transicionar(manager, id, businessId, [AppointmentStatus.PENDING], {
        status: AppointmentStatus.CONFIRMED,
      });
      await this.outbox.enqueue(manager, {
        eventType: EventNames.BOOKING_APPOINTMENT_CONFIRMED,
        aggregateType: "appointment",
        aggregateId: id,
        payload: { ...cuerpoDeCita(appt, businessId) },
      });
    });
    return this.findById(id, businessId);
  }

  async startService(id: string, businessId: string): Promise<Appointment> {
    const appt = await this.findById(id, businessId);
    if (appt.status !== AppointmentStatus.CONFIRMED) {
      throw new BadRequestException(
        "Solo se puede iniciar una cita confirmada"
      );
    }
    await this.dataSource.transaction((manager) =>
      transicionar(manager, id, businessId, [AppointmentStatus.CONFIRMED], {
        status: AppointmentStatus.IN_PROGRESS,
        // Reiniciar una cita no debe perder la hora a la que empezó de verdad.
        startedAt: appt.startedAt ?? new Date(),
      })
    );
    return this.findById(id, businessId);
  }

  /** Da la cita por atendida y suma los puntos de fidelidad al cliente. */
  async complete(id: string, businessId: string): Promise<Appointment> {
    const appt = await this.findById(id, businessId);
    if (!ESTADOS_COMPLETABLES.includes(appt.status)) {
      throw new BadRequestException(
        "Solo se puede completar una cita pendiente, confirmada o en progreso"
      );
    }
    // No se da por atendida una cita que aun no ha empezado: completar
    // arrastra el cobro y los puntos de fidelidad.
    const zona = await this.zonas.de(businessId);
    if (!esInstantePasadoEn(zona, appt.date, appt.startTime)) {
      throw new BadRequestException(
        "La cita todavía no ha empezado: no se puede dar por atendida"
      );
    }
    const pointsEarned = Math.round(
      appt.totalAmount * PROPORCION_PUNTOS_FIDELIDAD
    );
    await this.dataSource.transaction(async (manager) => {
      await transicionar(manager, id, businessId, ESTADOS_COMPLETABLES, {
        status: AppointmentStatus.COMPLETED,
        pointsEarned,
        completedAt: appt.completedAt ?? new Date(),
      });
      await this.outbox.enqueue(manager, {
        eventType: EventNames.BOOKING_APPOINTMENT_COMPLETED,
        aggregateType: "appointment",
        aggregateId: id,
        payload: { ...cuerpoDeCita(appt, businessId), pointsEarned },
      });
    });

    return this.findById(id, businessId);
  }

  /**
   * Cancela la cita. La antelacion minima solo se le exige al cliente.
   */
  async cancel(
    id: string,
    businessId: string,
    motivo: {
      tipo: CancelReason;
      nota?: string;
      /** Usuario que la cancela; nulo en los caminos sin sesión. */
      canceladaPor?: string;
    },
    opciones: { esCliente: boolean } = { esCliente: false }
  ): Promise<Appointment> {
    const appt = await this.findById(id, businessId);
    if (!ESTADOS_CANCELABLES.includes(appt.status)) {
      throw new BadRequestException(
        `No se puede cancelar una cita en estado ${appt.status}`
      );
    }

    if (
      opciones.esCliente &&
      (await this.faltaMenosDeLoMinimo(businessId, appt))
    ) {
      const horas = await this.politica.horasMinimasDeCancelacion(businessId);
      throw new ForbiddenException(
        `No se puede cancelar con menos de ${horas} horas de anticipacion`
      );
    }

    // El mismo instante en la fila y en el evento: son la misma cancelación.
    const cancelledAt = new Date();

    await this.dataSource.transaction(async (manager) => {
      await transicionar(manager, id, businessId, ESTADOS_CANCELABLES, {
        status: AppointmentStatus.CANCELLED,
        cancelReason: motivo.nota ?? null,
        cancelReasonType: motivo.tipo,
        cancelledBy: motivo.canceladaPor ?? null,
        cancelledAt,
      });
      await this.outbox.enqueue(manager, {
        eventType: EventNames.BOOKING_APPOINTMENT_CANCELLED,
        aggregateType: "appointment",
        aggregateId: id,
        payload: {
          ...cuerpoDeCita(appt, businessId),
          cancelReason: motivo.nota,
          cancelReasonType: motivo.tipo,
          cancelledBy: motivo.canceladaPor,
          // El instante de la cancelación, que no es la fecha de la cita.
          cancelledAt: cancelledAt.toISOString(),
        },
      });
    });

    return this.findById(id, businessId);
  }

  async markNoShow(id: string, businessId: string): Promise<Appointment> {
    const appt = await this.findById(id, businessId);
    if (!ESTADOS_DE_NO_ASISTENCIA.includes(appt.status)) {
      throw new BadRequestException(
        "Solo se puede marcar no-show en citas pendientes o confirmadas"
      );
    }
    // Nadie falta a una cita que aun no ha empezado: el planton ensucia la tasa
    // de asistencia y mancha el historial del cliente.
    const zona = await this.zonas.de(businessId);
    if (!esInstantePasadoEn(zona, appt.date, appt.startTime)) {
      throw new BadRequestException(
        "La cita todavía no ha empezado: no se puede marcar como no asistida"
      );
    }
    await this.dataSource.transaction(async (manager) => {
      await transicionar(manager, id, businessId, ESTADOS_DE_NO_ASISTENCIA, {
        status: AppointmentStatus.NO_SHOW,
      });
      await this.outbox.enqueue(manager, {
        eventType: EventNames.BOOKING_APPOINTMENT_NO_SHOWED,
        aggregateType: "appointment",
        aggregateId: id,
        payload: { ...cuerpoDeCita(appt, businessId) },
      });
    });
    return this.findById(id, businessId);
  }

  /** Mueve la cita a otra fecha y hora, conservando su duración y su estado. */
  async reschedule(
    id: string,
    businessId: string,
    newDate: string,
    newStartTime: string,
    opciones: { esCliente: boolean } = { esCliente: false }
  ): Promise<Appointment> {
    const appt = await this.findById(id, businessId);

    if (!ESTADOS_REAGENDABLES.includes(appt.status)) {
      throw new BadRequestException(
        `No se puede reagendar una cita en estado ${appt.status}`
      );
    }

    // Duración y reparto salen de los servicios congelados en la cita.
    const serviceDuration = duracionDeCliente(appt.appointmentServices);
    if (serviceDuration <= 0) {
      throw new BadRequestException(
        "La cita no tiene servicios: no se puede calcular su duracion"
      );
    }

    if (
      opciones.esCliente &&
      (await this.faltaMenosDeLoMinimo(businessId, appt))
    ) {
      const horas = await this.politica.horasMinimasDeCancelacion(businessId);
      throw new ForbiddenException(
        `No se puede reagendar con menos de ${horas} horas de anticipacion`
      );
    }

    const zona = await this.zonas.de(businessId);
    if (esInstantePasadoEn(zona, newDate, newStartTime)) {
      throw new BadRequestException(
        "No se puede reagendar a un horario pasado"
      );
    }

    const newEndTime = calculateEndTime(newStartTime, serviceDuration);
    const nuevoOcupadoHasta = finDeOcupacion(
      newStartTime,
      appt.appointmentServices
    );
    const reparto = repartoPorProfesional(
      newStartTime,
      newEndTime,
      appt.appointmentServices,
      appt.professionalId
    );
    const finGuardado = horaDeReloj(newEndTime);
    const ocupadoHastaGuardado = horaDeReloj(nuevoOcupadoHasta);
    const dayOfWeek = diaDeLaSemana(newDate);
    const available = await this.disponibilidad.franjaDentroDelHorario(
      businessId,
      newDate,
      dayOfWeek,
      reparto
    );
    if (!available)
      throw new BadRequestException("El nuevo horario no está disponible");

    // Pre-check de conflicto (UX) excluyendo la propia cita
    if (
      await this.disponibilidad.hayConflicto(businessId, newDate, reparto, id)
    )
      throw new BadRequestException("Ya existe una cita en el nuevo horario");

    exigirTiempoRestante();

    // Con las agendas tomadas se repiten las comprobaciones de solapes, sin
    // contar la propia cita, y de bloqueos.
    await this.dataSource.transaction(async (manager) => {
      await tomarAgendas(
        manager,
        businessId,
        reparto.map((o) => o.professionalId)
      );
      await this.exigirAgendaLibre(
        manager,
        businessId,
        newDate,
        reparto,
        id,
        "Ya existe una cita en el nuevo horario"
      );

      // El estado no se toca: una cita confirmada sigue confirmada al moverla.
      await transicionar(manager, id, businessId, ESTADOS_REAGENDABLES, {
        date: newDate,
        startTime: newStartTime,
        endTime: finGuardado,
        ocupadoHasta: ocupadoHastaGuardado,
      });

      await this.outbox.enqueue(manager, {
        eventType: EventNames.BOOKING_APPOINTMENT_RESCHEDULED,
        aggregateType: "appointment",
        aggregateId: id,
        payload: {
          ...cuerpoDeCita(appt, businessId, {
            date: newDate,
            startTime: newStartTime,
            endTime: finGuardado,
          }),
          previousDate: appt.date,
          previousStartTime: appt.startTime,
        },
      });
    });
    return this.findById(id, businessId);
  }

  /**
   * Rechaza la reserva si, ya dentro de la transacción y con las agendas
   * tomadas, pisa otra cita viva o un bloqueo de alguno de sus profesionales.
   */
  private async exigirAgendaLibre(
    manager: EntityManager,
    businessId: string,
    date: string,
    reparto: OcupacionDeProfesional[],
    excludeId?: string,
    mensajeDeSolape = "Ya existe una cita en ese horario"
  ): Promise<void> {
    if (
      await this.disponibilidad.hayConflictoEn(
        manager,
        businessId,
        date,
        reparto,
        excludeId
      )
    ) {
      throw new BadRequestException(mensajeDeSolape);
    }
    if (
      await this.disponibilidad.hayBloqueoEn(manager, businessId, date, reparto)
    ) {
      throw new BadRequestException(
        "El horario seleccionado no está disponible"
      );
    }
  }

  /** Obtiene una cita del negocio con sus servicios; lanza 404 si no existe. */
  async findById(id: string, businessId: string): Promise<Appointment> {
    const appt = await this.apptRepo.findOne({
      where: { id, businessId },
      relations: {
        appointmentServices: true,
      },
    });
    if (!appt) throw new NotFoundException("Cita no encontrada");
    return appt;
  }

  /**
   * Exige que la cita sea del profesional que la opera: la atiende él, o una
   * de sus líneas. Un PROFESSIONAL ve la agenda entera, pero solo mueve sus
   * citas. Falla cerrado: si core no responde, no se opera.
   */
  async exigirCitaPropia(
    id: string,
    businessId: string,
    userId: string
  ): Promise<void> {
    const [cita, perfil] = await Promise.all([
      this.apptRepo.findOne({
        where: { id, businessId },
        relations: { appointmentServices: true },
      }),
      this.http.pedir<{ id: string } | null>(
        "core",
        `/internal/profiles/professional-by-user?userId=${encodeURIComponent(userId)}&businessId=${encodeURIComponent(businessId)}`
      ),
    ]);
    if (!cita) throw new NotFoundException("Cita no encontrada");

    const propia =
      !!perfil &&
      (cita.professionalId === perfil.id ||
        (cita.appointmentServices ?? []).some(
          (linea) => linea.professionalId === perfil.id
        ));
    if (!propia) {
      throw new ForbiddenException(
        "Solo puedes operar tus propias citas: esta la atiende otro profesional"
      );
    }
  }

  /** Lista las citas del negocio con filtros (estado, fecha, profesional, cliente) y paginación. */
  async findByBusiness(
    businessId: string,
    filters: {
      status?: AppointmentStatus;
      date?: string;
      professionalId?: string;
      clientId?: string;
      search?: string;
      branchId?: string;
      /** Solo las que ya pasaron sin cerrarse. */
      vencidas?: boolean;
      /** Quien pregunta pidio un orden concreto por columna. */
      ordenPedido?: boolean;
      /** La búsqueda no mira el correo ni el teléfono del cliente. */
      soloNombre?: boolean;
    },
    pagination: PaginateParams
  ): Promise<IPaginatedResponse<Appointment>> {
    const base: Record<string, unknown> = { businessId };
    if (filters.status) base.status = filters.status;
    if (filters.date) base.date = filters.date;
    if (filters.professionalId) base.professionalId = filters.professionalId;
    if (filters.clientId) base.clientId = filters.clientId;
    if (filters.branchId) base.branchId = filters.branchId;

    const where = await this.condicionesDeBusqueda(
      businessId,
      base,
      filters.search,
      filters.soloNombre
    );

    return paginate(this.apptRepo, pagination, {
      where: filters.vencidas
        ? await this.soloLasVencidas(businessId, where)
        : where,
      relations: ["appointmentServices"],
      // Sin orden pedido manda el de la agenda: lo mas reciente primero. Al
      // ordenar por dia, la hora es el segundo criterio.
      order: filters.ordenPedido
        ? pagination.sort === "date"
          ? { date: pagination.order, startTime: "ASC" }
          : { [pagination.sort]: pagination.order }
        : { date: "DESC", startTime: "ASC" },
    });
  }

  /** Estados de los que una cita todavia tiene que salir. */
  private static readonly SIN_CERRAR = [
    AppointmentStatus.PENDING,
    AppointmentStatus.CONFIRMED,
  ];

  /** Acota las condiciones a las citas cuya hora ya pasó y siguen sin cerrar. */
  private async soloLasVencidas(
    businessId: string,
    where: FindOptionsWhere<Appointment> | FindOptionsWhere<Appointment>[]
  ): Promise<FindOptionsWhere<Appointment>[]> {
    const zona = await this.zonas.de(businessId);
    const { fecha, hora } = ahoraEnLaZona(zona);
    const condiciones = Array.isArray(where) ? where : [where];

    return condiciones.flatMap((condicion) => [
      {
        ...condicion,
        status: In(AppointmentsService.SIN_CERRAR),
        date: LessThan(fecha),
      },
      {
        ...condicion,
        status: In(AppointmentsService.SIN_CERRAR),
        date: fecha,
        startTime: LessThan(hora),
      },
    ]);
  }

  /** Cuantas citas quedan por cerrar, para el contador de su pestaña. */
  async contarVencidas(
    businessId: string,
    filters: { search?: string; branchId?: string; soloNombre?: boolean } = {}
  ): Promise<number> {
    const base: Record<string, unknown> = { businessId };
    if (filters.branchId) base.branchId = filters.branchId;
    const where = await this.condicionesDeBusqueda(
      businessId,
      base,
      filters.search,
      filters.soloNombre
    );

    return this.apptRepo.count({
      where: await this.soloLasVencidas(businessId, where),
    });
  }

  /** Cuantas citas hay de cada estado, respetando la busqueda. */
  async contarPorEstado(
    businessId: string,
    filters: { search?: string; branchId?: string; soloNombre?: boolean } = {}
  ): Promise<Record<string, number>> {
    const base: Record<string, unknown> = { businessId };
    if (filters.branchId) base.branchId = filters.branchId;
    const where = await this.condicionesDeBusqueda(
      businessId,
      base,
      filters.search,
      filters.soloNombre
    );

    // `condicionesDeBusqueda` puede devolver varias condiciones (un OR): se
    // cuenta sobre cada una y se suma por estado.
    const condiciones = Array.isArray(where) ? where : [where];
    const cuenta: Record<string, number> = {};
    for (const condicion of condiciones) {
      const filas = await this.apptRepo
        .createQueryBuilder("a")
        .select("a.status", "status")
        .addSelect("COUNT(*)", "total")
        .where(condicion)
        .groupBy("a.status")
        .getRawMany<{ status: string; total: string }>();
      for (const fila of filas) {
        cuenta[fila.status] = (cuenta[fila.status] ?? 0) + Number(fila.total);
      }
    }
    return cuenta;
  }

  /**
   * Traduce el texto buscado a condiciones sobre la cita: el cliente se
   * resuelve en core y el servicio por el nombre congelado en la cita. Sin
   * core la búsqueda falla (503): buscar solo por servicio daría por vacía una
   * búsqueda que no se hizo entera.
   */
  private async condicionesDeBusqueda(
    businessId: string,
    base: Record<string, unknown>,
    search?: string,
    soloNombre = false
  ): Promise<Record<string, unknown> | Record<string, unknown>[]> {
    const texto = search?.trim();
    if (!texto) return base;

    const clientIds = await this.http.pedir<string[]>(
      "core",
      `/internal/clients/search?businessId=${businessId}&q=${encodeURIComponent(texto)}${soloNombre ? "&soloNombre=true" : ""}`
    );

    const patron = ILike(`%${escapeLikePattern(texto)}%`);
    const condiciones: Record<string, unknown>[] = [
      { ...base, appointmentServices: { serviceName: patron } },
    ];
    if (clientIds?.length) {
      condiciones.push({ ...base, clientId: In(clientIds) });
    }

    return condiciones;
  }

  /**
   * Citas de un usuario cliente en todos los negocios donde haya reservado,
   * traduciendo antes sus fichas de cliente en core.
   */
  async findByClientUser(
    userId: string,
    pagination: PaginateParams
  ): Promise<IPaginatedResponse<Appointment>> {
    const clientIds = await this.fichas.de(userId);
    if (clientIds.length === 0) {
      return { data: [], meta: metadataDePaginacion(pagination, 0) };
    }

    return paginate(this.apptRepo, pagination, {
      where: { clientId: In(clientIds) },
      relations: ["appointmentServices"],
      order: { date: "DESC", startTime: "ASC" },
    });
  }

  /**
   * Cita concreta del cliente autenticado. El negocio sale de la propia cita,
   * no de la cabecera: un cliente no pertenece a ningún negocio.
   */
  async findByIdForClientUser(
    id: string,
    userId: string
  ): Promise<Appointment> {
    const cita = await this.apptRepo.findOne({
      where: { id },
      relations: ["appointmentServices"],
    });
    if (!cita) throw new NotFoundException("Cita no encontrada");

    const clientIds = await this.fichas.de(userId);
    if (!clientIds.includes(cita.clientId)) {
      throw new NotFoundException("Cita no encontrada");
    }

    return cita;
  }

  /** Cancela una cita propia del cliente, sujeta a la antelación mínima. */
  async cancelForClientUser(
    id: string,
    userId: string,
    nota?: string
  ): Promise<Appointment> {
    const cita = await this.findByIdForClientUser(id, userId);
    return this.cancel(
      id,
      cita.businessId,
      { tipo: CancelReason.CLIENTE_CANCELA, nota, canceladaPor: userId },
      { esCliente: true }
    );
  }

  /** Reagenda una cita propia del cliente, sujeta a la antelación mínima. */
  async rescheduleForClientUser(
    id: string,
    userId: string,
    newDate: string,
    newStartTime: string
  ): Promise<Appointment> {
    const cita = await this.findByIdForClientUser(id, userId);
    return this.reschedule(id, cita.businessId, newDate, newStartTime, {
      esCliente: true,
    });
  }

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

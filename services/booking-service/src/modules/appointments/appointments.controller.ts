import {
  BadRequestException,
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  Query,
  ParseUUIDPipe,
} from "@nestjs/common";
import { AppointmentsService } from "./appointments.service";
import { ContratosInternosDeCitasService } from "./contratos-internos.service";
import { AvailabilityQueryService } from "./availability-query.service";
import { AppointmentStatus, Role } from "@beautyspot/shared-types";
import {
  Roles,
  Public,
  BranchId,
  BusinessId,
  CurrentUser,
  SkipBusinessScope,
  Internal,
} from "@beautyspot/nest-common";
import { parsePaginationQuery } from "@beautyspot/shared-utils";
import {
  CreateAppointmentDto,
  CancelDto,
  CancelMineDto,
  RescheduleDto,
  AvailabilityQueryDto,
  WalkInDto,
} from "./dto/appointment.dto";

/** Lo que el controlador necesita saber de quien opera una cita. */
interface UsuarioQueOpera {
  userId: string;
  role: Role;
}

/** Endpoints de gestión de citas del negocio (crear, listar y transiciones de estado). */
@Controller("appointments")
export class AppointmentsController {
  constructor(
    private readonly service: AppointmentsService,
    private readonly disponibilidad: AvailabilityQueryService
  ) {}

  /** Crea una cita a nombre del personal del negocio. */
  @Roles(Role.OWNER, Role.ADMIN, Role.RECEPTIONIST)
  @Post()
  async create(
    @BusinessId() businessId: string,
    @BranchId() branchId: string | undefined,
    @CurrentUser("userId") userId: string,
    @Body() dto: CreateAppointmentDto
  ) {
    return this.service.create(businessId, {
      ...dto,
      branchId: dto.branchId ?? branchId,
      createdBy: userId,
    });
  }

  /** Registra un walk-in ya atendido: nace completado y con sus puntos. */
  @Roles(Role.OWNER, Role.ADMIN, Role.RECEPTIONIST)
  @Post("walk-in")
  async walkIn(
    @BusinessId() businessId: string,
    @BranchId() branchId: string | undefined,
    @CurrentUser("userId") userId: string,
    @Body() dto: WalkInDto
  ) {
    return this.service.registrarWalkIn(businessId, {
      ...dto,
      branchId: dto.branchId ?? branchId,
      createdBy: userId,
    });
  }

  /** Franjas de un profesional, o de todo el equipo si solo llega el negocio. */
  @Public()
  @Get("availability")
  async getAvailability(@Query() query: AvailabilityQueryDto) {
    if (query.professionalId) {
      return this.disponibilidad.franjasDeProfesionalPublico(
        query.professionalId,
        query.date,
        query.duration
      );
    }

    if (query.businessId) {
      return this.disponibilidad.franjasDelNegocio(
        query.businessId,
        query.date,
        query.duration,
        await this.disponibilidad.equipoDeLaSede(
          query.businessId,
          query.branchId
        )
      );
    }

    throw new BadRequestException(
      "Indica un profesional o el negocio para consultar la disponibilidad"
    );
  }

  /**
   * Citas del cliente autenticado. El filtro sale del token, nunca de la
   * query.
   */
  @Roles(Role.CLIENT)
  @SkipBusinessScope()
  @Get("mine")
  async findMine(
    @CurrentUser("userId") userId: string,
    @Query() query: Record<string, unknown>
  ) {
    const pagination = parsePaginationQuery(query, [
      "date",
      "startTime",
      "createdAt",
    ]);
    return this.service.findByClientUser(userId, pagination);
  }

  /** Detalle de una cita propia del cliente. */
  @Roles(Role.CLIENT)
  @SkipBusinessScope()
  @Get("mine/:id")
  async findMineById(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser("userId") userId: string
  ) {
    return this.service.findByIdForClientUser(id, userId);
  }

  /** Cancelación de una cita propia por parte del cliente. */
  @Roles(Role.CLIENT)
  @SkipBusinessScope()
  @Post("mine/:id/cancel")
  async cancelMine(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser("userId") userId: string,
    @Body() dto: CancelMineDto
  ) {
    return this.service.cancelForClientUser(id, userId, dto.nota);
  }

  /** Reagendado de una cita propia por parte del cliente. */
  @Roles(Role.CLIENT)
  @SkipBusinessScope()
  @Patch("mine/:id/reschedule")
  async rescheduleMine(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser("userId") userId: string,
    @Body() dto: RescheduleDto
  ) {
    return this.service.rescheduleForClientUser(
      id,
      userId,
      dto.date,
      dto.startTime
    );
  }

  /** Un PROFESSIONAL ve todas las citas, pero solo opera las suyas. */
  private async soloSiEsSuya(
    id: string,
    businessId: string,
    usuario: UsuarioQueOpera
  ): Promise<void> {
    if (usuario.role === Role.PROFESSIONAL) {
      await this.service.exigirCitaPropia(id, businessId, usuario.userId);
    }
  }

  /** Lista las citas del negocio con filtros y paginación. */
  @Roles(Role.OWNER, Role.ADMIN, Role.RECEPTIONIST, Role.PROFESSIONAL)
  @Get()
  async findAll(
    @BusinessId() businessId: string,
    @BranchId() branchId: string | undefined,
    @CurrentUser("role") role: Role,
    @Query() query: Record<string, unknown>,
    @Query("status") status?: AppointmentStatus,
    @Query("date") date?: string,
    @Query("professionalId") professionalId?: string,
    @Query("clientId") clientId?: string,
    @Query("search") search?: string,
    @Query("vencidas") vencidas?: string
  ) {
    const CAMPOS_ORDENABLES = ["date", "startTime", "createdAt", "updatedAt"];
    const pagination = parsePaginationQuery(query, CAMPOS_ORDENABLES);
    // El orden pedido se lee de la peticion, no del que pone por defecto.
    const ordenPedido =
      typeof query.sort === "string" && CAMPOS_ORDENABLES.includes(query.sort);

    return this.service.findByBusiness(
      businessId,
      {
        status,
        date,
        professionalId,
        clientId,
        search,
        branchId,
        vencidas: vencidas === "true",
        ordenPedido,
        soloNombre: role === Role.PROFESSIONAL,
      },
      pagination
    );
  }

  /** Cuántas citas hay de cada estado, para los contadores de la agenda. */
  @Roles(Role.OWNER, Role.ADMIN, Role.RECEPTIONIST, Role.PROFESSIONAL)
  @Get("resumen-por-estado")
  async resumenPorEstado(
    @BusinessId() businessId: string,
    @BranchId() branchId: string | undefined,
    @CurrentUser("role") role: Role,
    @Query("search") search?: string
  ) {
    // El profesional no ve el contacto del cliente, así que tampoco busca por él.
    const filtros = {
      search,
      branchId,
      soloNombre: role === Role.PROFESSIONAL,
    };
    // Las vencidas viajan junto a los estados, aunque no sean uno de ellos.
    const [porEstado, vencidas] = await Promise.all([
      this.service.contarPorEstado(businessId, filtros),
      this.service.contarVencidas(businessId, filtros),
    ]);
    return { ...porEstado, VENCIDAS: vencidas };
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.RECEPTIONIST, Role.PROFESSIONAL)
  @Get(":id")
  async findById(
    @Param("id", ParseUUIDPipe) id: string,
    @BusinessId() businessId: string
  ) {
    return this.service.findById(id, businessId);
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.PROFESSIONAL, Role.RECEPTIONIST)
  @Post(":id/confirm")
  async confirm(
    @Param("id", ParseUUIDPipe) id: string,
    @BusinessId() businessId: string,
    @CurrentUser() usuario: UsuarioQueOpera
  ) {
    await this.soloSiEsSuya(id, businessId, usuario);
    return this.service.confirm(id, businessId);
  }

  /** Marca el inicio del servicio de una cita confirmada. */
  @Roles(Role.OWNER, Role.ADMIN, Role.PROFESSIONAL)
  @Post(":id/start")
  async start(
    @Param("id", ParseUUIDPipe) id: string,
    @BusinessId() businessId: string,
    @CurrentUser() usuario: UsuarioQueOpera
  ) {
    await this.soloSiEsSuya(id, businessId, usuario);
    return this.service.startService(id, businessId);
  }

  /** Completa la cita y otorga los puntos de fidelidad. */
  @Roles(Role.OWNER, Role.ADMIN, Role.PROFESSIONAL, Role.RECEPTIONIST)
  @Post(":id/complete")
  async complete(
    @Param("id", ParseUUIDPipe) id: string,
    @BusinessId() businessId: string,
    @CurrentUser() usuario: UsuarioQueOpera
  ) {
    await this.soloSiEsSuya(id, businessId, usuario);
    return this.service.complete(id, businessId);
  }

  /** Cancela una cita desde el panel, sin la antelación mínima del cliente. */
  @Roles(Role.OWNER, Role.ADMIN, Role.RECEPTIONIST)
  @Post(":id/cancel")
  async cancel(
    @Param("id", ParseUUIDPipe) id: string,
    @BusinessId() businessId: string,
    @CurrentUser("userId") userId: string,
    @Body() dto: CancelDto
  ) {
    return this.service.cancel(id, businessId, {
      tipo: dto.motivo,
      nota: dto.nota,
      canceladaPor: userId,
    });
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.PROFESSIONAL, Role.RECEPTIONIST)
  @Post(":id/no-show")
  async noShow(
    @Param("id", ParseUUIDPipe) id: string,
    @BusinessId() businessId: string,
    @CurrentUser() usuario: UsuarioQueOpera
  ) {
    await this.soloSiEsSuya(id, businessId, usuario);
    return this.service.markNoShow(id, businessId);
  }

  @Roles(Role.OWNER, Role.ADMIN, Role.RECEPTIONIST)
  @Patch(":id/reschedule")
  async reschedule(
    @Param("id", ParseUUIDPipe) id: string,
    @BusinessId() businessId: string,
    @Body() dto: RescheduleDto
  ) {
    return this.service.reschedule(id, businessId, dto.date, dto.startTime);
  }
}

/** Endpoint interno para que otros servicios consulten el historial de citas de un profesional. */
@Internal()
@Controller("internal/appointments")
export class InternalAppointmentsController {
  constructor(
    private readonly contratos: ContratosInternosDeCitasService,
    private readonly disponibilidad: AvailabilityQueryService
  ) {}

  /** Indica si un profesional tiene historial de citas (usado antes de eliminarlo). */
  @Get("professional/:professionalId/has-history")
  async professionalHasHistory(
    @Param("professionalId", ParseUUIDPipe) professionalId: string,
    @Query("businessId") businessId: string
  ) {
    return this.contratos.professionalHasHistory(professionalId, businessId);
  }

  /**
   * Fichas que ha atendido el profesional, con las que el core acota que
   * clientes ve quien solo atiende.
   */
  @Get("professional/:professionalId/client-ids")
  async clientIdsAtendidos(
    @Param("professionalId", ParseUUIDPipe) professionalId: string,
    @Query("businessId") businessId: string
  ) {
    return this.contratos.clientIdsAtendidosPor(professionalId, businessId);
  }

  /** Minutos disponibles de cada profesional del negocio ese día. */
  @Get("capacidad")
  async capacidad(
    @Query("businessId") businessId: string,
    @Query("date") date: string
  ) {
    return this.disponibilidad.capacidadDelDia(businessId, date);
  }

  /** Datos de cobro de una cita del negocio: importe, estado y cliente. */
  @Get(":appointmentId/cobro")
  async datosDeCobro(
    @Param("appointmentId", ParseUUIDPipe) appointmentId: string,
    @Query("businessId") businessId: string
  ) {
    return this.contratos.datosDeCobro(appointmentId, businessId);
  }

  /** Indica si un usuario puede reseñar una cita (usada por el marketplace). */
  @Get(":appointmentId/resenable")
  async citaResenable(
    @Param("appointmentId", ParseUUIDPipe) appointmentId: string,
    @Query("userId") userId: string,
    @Query("businessId") businessId: string
  ) {
    return this.contratos.citaReseñablePor(appointmentId, userId, businessId);
  }
}

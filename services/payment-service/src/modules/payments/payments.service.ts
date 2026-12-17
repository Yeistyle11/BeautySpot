import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import { InjectDataSource, InjectRepository } from "@nestjs/typeorm";
import { Repository, DataSource, EntityManager, In, IsNull } from "typeorm";
import {
  ErrorDeServicioInterno,
  exigirClienteDelNegocio,
  InternalHttpClient,
  ZonaDelNegocioService,
} from "@beautyspot/nest-common";
import {
  diaSiguiente,
  fechaDeHoyEn,
  instanteDe,
  redondearAPesos,
  repartirProporcional,
} from "@beautyspot/shared-utils";
import { PaymentEntity } from "./payment.entity";
import { PaymentSplitEntity } from "./payment-split.entity";
import { CashSessionEntity } from "../cash-register/cash-session.entity";
import { CashMovementEntity } from "../cash-register/cash-movement.entity";
import {
  AppointmentStatus,
  METODO_MIXTO,
  MetodoDeCobro,
  PaymentMethod,
  PaymentStatus,
  CashMovementType,
  IPaginatedResponse,
  InvoiceStatus,
  Role,
} from "@beautyspot/shared-types";
import { esViolacionDeUnicidad, OutboxService } from "@beautyspot/nest-common";
import { paginarQueryBuilder, PaginateParams } from "@beautyspot/database";
import {
  EventNames,
  RefundProcessedPayload,
  ServicioDeLaCita,
} from "@beautyspot/event-types";
import { VALOR_DEL_PUNTO } from "@beautyspot/shared-constants";

/** Días desde el pago dentro de los que se admite un reembolso. */
const REFUND_WINDOW_DAYS = 30;

/**
 * Estados en que un cobro sigue vivo: cuenta como el cobro de su cita, y
 * mientras exista esa cita no se vuelve a cobrar.
 */
export const ESTADOS_VIVOS: PaymentStatus[] = [
  PaymentStatus.PENDING,
  PaymentStatus.COMPLETED,
  PaymentStatus.PARTIALLY_REFUNDED,
];

/** Estados desde los que se puede devolver: lo cobrado y aún no devuelto entero. */
const ESTADOS_DEVOLVIBLES: PaymentStatus[] = [
  PaymentStatus.COMPLETED,
  PaymentStatus.PARTIALLY_REFUNDED,
];

/** Estados de la cita que no se cobran: no se prestó el servicio. */
const CITAS_NO_COBRABLES: AppointmentStatus[] = [
  AppointmentStatus.CANCELLED,
  AppointmentStatus.NO_SHOW,
];

/** Lo que queda por devolver de un cobro. */
export function pendienteDeDevolver(payment: PaymentEntity): number {
  return redondearAPesos(
    Number(payment.amount) - Number(payment.refundAmount ?? 0)
  );
}

/** Datos de cobro de una cita, tal y como los devuelve booking. */
interface CobroDeCita {
  clientId: string;
  totalAmount: number;
  status?: AppointmentStatus;
  services?: ServicioDeLaCita[];
}

/**
 * Que se vendio, para el listado de movimientos de caja; el cliente se
 * resuelve al leer y no se copia aqui.
 */
export function conceptoDelCobro(servicios?: ServicioDeLaCita[]): string {
  const nombres = (servicios ?? []).map((s) => s.name).filter(Boolean);
  return nombres.length > 0 ? nombres.join(", ") : "Venta en mostrador";
}

/**
 * Registra pagos manuales y sus reembolsos, publicando cada operación vía Outbox
 * y protegiendo los reembolsos contra dobles aplicaciones concurrentes.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @InjectRepository(PaymentEntity)
    private readonly repo: Repository<PaymentEntity>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly outbox: OutboxService,
    private readonly zonas: ZonaDelNegocioService,
    private readonly http: InternalHttpClient
  ) {}

  /** Registra un pago y emite el evento PAYMENT_REGISTERED en la misma transacción. */
  async create(
    businessId: string,
    data: {
      appointmentId?: string;
      clientId: string;
      amount: number;
      method: PaymentMethod;
      reference?: string;
      notes?: string;
      registeredBy: string;
      branchId?: string;
      puntosUsados?: number;
      solicitudId?: string;
      descuentoComercial?: number;
      motivoDescuento?: string;
      propina?: number;
      metodos?: { method: PaymentMethod; amount: number }[];
      rol?: Role;
    }
  ): Promise<PaymentEntity> {
    const puntosUsados = data.puntosUsados ?? 0;
    const descuento = puntosUsados * VALOR_DEL_PUNTO;
    const descuentoComercial = data.descuentoComercial ?? 0;
    const propina = data.propina ?? 0;

    // El descuento sale del margen del negocio, asi que lo concede quien
    // responde por el. Recepcion cobra, pero no regala.
    if (descuentoComercial > 0 && data.rol === Role.RECEPTIONIST) {
      throw new ForbiddenException(
        "Solo el dueño o un administrador pueden aplicar un descuento"
      );
    }
    if (descuentoComercial > 0 && !data.motivoDescuento?.trim()) {
      throw new BadRequestException(
        "Escribe el motivo del descuento: sin él no se sabe qué se regaló"
      );
    }

    // El intento identifica la reserva de puntos en core: sin él, un reenvío
    // los descontaría dos veces y un canje huérfano no se podría reconciliar.
    if (puntosUsados > 0 && !data.solicitudId) {
      throw new BadRequestException(
        "Para canjear puntos hace falta el identificador de la solicitud"
      );
    }

    const splits = this.repartoDelCobro(data, propina);

    // Un cobro de cero no es una operacion: o es un error de tecleo o es una
    // cortesia, que merece su propio concepto. En un canje si es legitimo: los
    // puntos cubren el resto de lo que el cliente no pone.
    if (data.amount <= 0 && puntosUsados === 0) {
      throw new BadRequestException("El monto tiene que ser mayor que cero");
    }

    // Lo que se cobró solo lo sabe booking: payment guarda el importe, no el
    // detalle. Se toma de la misma consulta que ya valida la cita.
    // El cliente tiene que ser del negocio: el de la cita si la hay, y si no
    // lo confirma core.
    let services: ServicioDeLaCita[] | undefined;
    if (data.appointmentId) {
      services = await this.validarContraLaCita(
        businessId,
        data.appointmentId,
        data.amount + descuento + descuentoComercial,
        data.clientId
      );
    } else {
      await exigirClienteDelNegocio(this.http, businessId, data.clientId);
    }

    // Los puntos se descuentan antes de escribir nada, porque es el descuento
    // lo que decide el importe. Va lo último de las validaciones para que un
    // cobro rechazado por otro motivo no obligue a devolverlos.
    if (puntosUsados > 0) {
      await this.reservarLosPuntos(
        businessId,
        data.clientId,
        data.solicitudId!,
        puntosUsados
      );
    }

    // La zona, antes de abrir la transaccion: dentro se sostiene el bloqueo de
    // la unica sesion de caja abierta de la sede.
    const zona = await this.zonas.de(businessId);

    try {
      return await this.registrar(
        businessId,
        data,
        puntosUsados,
        descuento,
        services,
        splits,
        zona
      );
    } catch (error) {
      // El segundo envio del mismo intento choca contra el indice: se devuelve
      // el cobro que ya se hizo. Sus puntos no se tocan: la reserva de este
      // reenvío no descontó nada, y devolver desharía el canje del cobro bueno.
      if (esViolacionDeUnicidad(error) && data.solicitudId) {
        const previo = await this.repo.findOne({
          where: { businessId, solicitudId: data.solicitudId },
        });
        if (previo) return previo;
      }

      // El cobro no llegó a escribirse, así que los puntos reservados vuelven a
      // su sitio.
      if (puntosUsados > 0) {
        await this.devolverLosPuntos(
          businessId,
          data.clientId,
          data.solicitudId!
        );
      }

      if (!esViolacionDeUnicidad(error)) throw error;

      // Otro cobro de la misma cita que ganó la carrera.
      if (error.constraint === "uq_payments_cita_viva") {
        throw new ConflictException("Esta cita ya tiene un pago registrado");
      }
      throw error;
    }
  }

  /** Escribe el cobro, su entrada en caja y sus eventos, todo en una transacción. */
  private async registrar(
    businessId: string,
    data: Parameters<PaymentsService["create"]>[1],
    puntosUsados: number,
    descuento: number,
    services: ServicioDeLaCita[] | undefined,
    splits: { method: PaymentMethod; amount: number }[],
    zona: string
  ): Promise<PaymentEntity> {
    return this.dataSource.transaction(async (manager) => {
      const payment = this.repo.create({
        ...data,
        businessId,
        puntosUsados,
        descuento,
        descuentoComercial: data.descuentoComercial ?? 0,
        motivoDescuento: data.motivoDescuento?.trim() || null,
        propina: data.propina ?? 0,
        // Las lineas se guardan con el cobro; el `cascade` de insercion las
        // escribe con el id que acaba de recibir.
        splits: splits.map((linea) =>
          manager.getRepository(PaymentSplitEntity).create(linea)
        ),
        method:
          splits.length > 1
            ? (METODO_MIXTO as MetodoDeCobro)
            : splits[0].method,
      });
      const savedPayment = await manager
        .getRepository(PaymentEntity)
        .save(payment);

      await this.registrarEntradaEnCaja(
        manager,
        businessId,
        savedPayment,
        splits,
        services
      );

      await this.outbox.enqueue(manager, {
        eventType: EventNames.PAYMENT_PAYMENT_REGISTERED,
        aggregateType: "payment",
        aggregateId: savedPayment.id,
        payload: {
          paymentId: savedPayment.id,
          businessId,
          appointmentId: savedPayment.appointmentId,
          clientId: savedPayment.clientId,
          amount: Number(savedPayment.amount),
          propina: Number(savedPayment.propina),
          method: savedPayment.method,
          metodos: splits,
          date: fechaDeHoyEn(zona, savedPayment.createdAt),
          services,
        },
      });

      // El saldo ya lo movió core al reservar; este evento confirma allí el
      // canje, que así deja de poder devolverse.
      if (puntosUsados > 0) {
        await this.outbox.enqueue(manager, {
          eventType: EventNames.PAYMENT_POINTS_REDEEMED,
          aggregateType: "payment",
          aggregateId: savedPayment.id,
          payload: {
            paymentId: savedPayment.id,
            businessId,
            clientId: savedPayment.clientId,
            solicitudId: data.solicitudId!,
            points: puntosUsados,
            discount: descuento,
          },
        });
      }

      return savedPayment;
    });
  }

  /**
   * Las lineas del cobro: las que vengan, o una sola con el medio indicado.
   * Suman el importe mas la propina, que es el dinero que entra de verdad; el
   * cuadre se comprueba aqui porque depende de los dos campos.
   */
  private repartoDelCobro(
    data: Parameters<PaymentsService["create"]>[1],
    propina: number
  ): { method: PaymentMethod; amount: number }[] {
    const total = redondearAPesos(data.amount + propina);

    if (!data.metodos?.length) {
      return [{ method: data.method, amount: total }];
    }

    const repartido = redondearAPesos(
      data.metodos.reduce((suma, linea) => suma + linea.amount, 0)
    );
    if (repartido !== total) {
      throw new BadRequestException(
        `El reparto suma $${repartido} y el cobro es de $${total}: revisa las partes`
      );
    }

    const medios = new Set(data.metodos.map((linea) => linea.method));
    if (medios.size !== data.metodos.length) {
      throw new BadRequestException(
        "Cada medio de pago va una sola vez en el reparto"
      );
    }

    return data.metodos.map((linea) => ({
      method: linea.method,
      amount: redondearAPesos(linea.amount),
    }));
  }

  /**
   * De las citas indicadas, las que ya tienen un cobro vivo; un cobro anulado
   * no cuenta.
   */
  async citasYaCobradas(
    businessId: string,
    appointmentIds: string[]
  ): Promise<string[]> {
    if (appointmentIds.length === 0) return [];

    const cobros = await this.repo.find({
      where: {
        businessId,
        appointmentId: In(appointmentIds),
        status: In(ESTADOS_VIVOS),
      },
      select: { appointmentId: true },
    });

    return cobros.map((c) => c.appointmentId);
  }

  /**
   * Si hay un cobro registrado con ese intento, en cualquier estado. Lo
   * pregunta el barrido de canjes de core antes de devolver unos puntos.
   */
  async existeCobroDeLaSolicitud(
    businessId: string,
    solicitudId: string
  ): Promise<boolean> {
    return this.repo.exists({ where: { businessId, solicitudId } });
  }

  /**
   * Descuenta en core los puntos que va a gastar el cobro, a nombre del intento
   * (`solicitudId`): reservar otra vez el mismo intento no descuenta de nuevo.
   * Core los mueve en una sola sentencia condicionada, así que de dos cobros
   * simultáneos del mismo cliente el segundo recibe un 409.
   */
  private async reservarLosPuntos(
    businessId: string,
    clientId: string,
    solicitudId: string,
    puntos: number
  ): Promise<void> {
    if (!Number.isInteger(puntos) || puntos <= 0) {
      throw new BadRequestException("Los puntos a canjear no son válidos");
    }

    try {
      await this.http.enviar<{ loyaltyPoints: number }>(
        "core",
        `/internal/clients/${clientId}/puntos/reservar`,
        { businessId, solicitudId, puntos }
      );
    } catch (error) {
      // Solo el 409 de core significa que no le alcanzan los puntos; cualquier
      // otro fallo es de la llamada.
      if (error instanceof ErrorDeServicioInterno && error.estado === 409) {
        throw new BadRequestException(
          "El cliente no tiene puntos suficientes o no pertenece a este negocio"
        );
      }

      this.logger.error(
        `No se pudieron reservar ${puntos} puntos del cliente ${clientId} del negocio ${businessId}: ${
          error instanceof Error ? error.message : "error desconocido"
        }`
      );
      throw error;
    }
  }

  /**
   * Devuelve a core los puntos reservados para un cobro que no llegó a
   * registrarse: es el compensatorio de {@link reservarLosPuntos}. Si esta
   * llamada falla, el barrido de canjes de core los devuelve al ver que el
   * cobro no existe.
   */
  private async devolverLosPuntos(
    businessId: string,
    clientId: string,
    solicitudId: string
  ): Promise<void> {
    try {
      await this.http.enviar<{ loyaltyPoints: number }>(
        "core",
        `/internal/clients/${clientId}/puntos/devolver`,
        { businessId, solicitudId }
      );
    } catch (error) {
      // No puede tumbar la petición: el cobro ya falló y lo que el usuario debe
      // ver es ese error, no el del compensatorio.
      this.logger.error(
        `No se pudieron devolver los puntos de la solicitud ${solicitudId} (cliente ${clientId}, negocio ${businessId}); los devolverá el barrido de core: ${
          error instanceof Error ? error.message : "error desconocido"
        }`
      );
    }
  }

  /**
   * Comprueba que la cita existe, es del negocio y de ese cliente, no está ya
   * cobrada y que el importe coincide con el suyo.
   */
  private async validarContraLaCita(
    businessId: string,
    appointmentId: string,
    amount: number,
    clientId: string
  ): Promise<ServicioDeLaCita[] | undefined> {
    const cita = await this.http.pedir<CobroDeCita | null>(
      "booking",
      `/internal/appointments/${appointmentId}/cobro?businessId=${businessId}`
    );
    if (!cita) {
      throw new BadRequestException(
        "La cita no existe o no pertenece a este negocio"
      );
    }
    // La cita es del negocio; su cliente, también. Cobrársela a otra ficha
    // colgaría el pago (y su factura) de quien no la tuvo.
    if (cita.clientId !== clientId) {
      throw new BadRequestException("El cliente del cobro no es el de la cita");
    }
    if (cita.status && CITAS_NO_COBRABLES.includes(cita.status)) {
      throw new BadRequestException(
        cita.status === AppointmentStatus.CANCELLED
          ? "La cita está cancelada: no se puede cobrar"
          : "El cliente no asistió a la cita: no se puede cobrar"
      );
    }

    const yaCobrada = await this.repo.findOne({
      where: {
        businessId,
        appointmentId,
        status: In(ESTADOS_VIVOS),
      },
    });
    if (yaCobrada) {
      throw new BadRequestException("Esta cita ya tiene un pago registrado");
    }

    if (Number(amount) !== cita.totalAmount) {
      throw new BadRequestException(
        `El importe no coincide con el de la cita ($${cita.totalAmount})`
      );
    }

    return cita.services;
  }

  /**
   * Anota el efectivo en la sesión de caja abierta, en la misma transacción que
   * el pago: si el arqueo no lo recoge, el cierre nunca cuadra.
   */
  private async registrarEntradaEnCaja(
    manager: EntityManager,
    businessId: string,
    payment: PaymentEntity,
    splits: { method: PaymentMethod; amount: number }[],
    services?: ServicioDeLaCita[]
  ): Promise<void> {
    const session = await this.cajaAbierta(
      manager,
      businessId,
      payment.branchId,
      splits.some((linea) => linea.method === PaymentMethod.CASH),
      "registrar un pago en efectivo"
    );
    if (!session) return;

    // Un movimiento por linea: el arqueo desglosa por medio y solo cuadra el
    // cajon contra el efectivo, asi que un cobro repartido tiene que llegarle
    // separado.
    const movimientos = manager.getRepository(CashMovementEntity);
    await movimientos.save(
      splits.map((linea) =>
        movimientos.create({
          cashSessionId: session.id,
          type: CashMovementType.IN,
          amount: linea.amount,
          concept: conceptoDelCobro(services),
          method: linea.method,
          paymentId: payment.id,
          registeredBy: payment.registeredBy,
        })
      )
    );
  }

  /**
   * Caja abierta del negocio. El efectivo la exige; los demás métodos devuelven
   * nulo cuando no la hay.
   */
  private async cajaAbierta(
    manager: EntityManager,
    businessId: string,
    branchId: string | null,
    hayEfectivo: boolean,
    accion: string
  ): Promise<CashSessionEntity | null> {
    // Se bloquea la fila mientras dure la transacción del cobro: sin esto, un
    // cierre en paralelo puede arquear la caja justo antes de que entre este
    // efectivo, y el movimiento queda fuera del cuadre.
    const session = await manager.getRepository(CashSessionEntity).findOne({
      where: { businessId, branchId: branchId ?? IsNull(), closedAt: IsNull() },
      lock: { mode: "pessimistic_write" },
    });
    if (session) return session;

    if (hayEfectivo) {
      throw new BadRequestException(
        `No hay una caja abierta: abre la caja antes de ${accion}`
      );
    }
    return null;
  }

  /** Devuelve el efectivo reembolsado a la caja abierta, si la hay. */
  private async registrarSalidaEnCaja(
    manager: EntityManager,
    businessId: string,
    payment: PaymentEntity,
    amount: number,
    refundedBy: string
  ): Promise<void> {
    // Del cajon solo puede salir lo que entro en efectivo: de un cobro
    // repartido se devuelve por caja esa parte, y el resto por donde entro.
    // Descontando lo que ya salió por caja en devoluciones anteriores.
    const enEfectivo =
      (await this.efectivoDelCobro(manager, payment)) -
      (await this.efectivoYaDevuelto(manager, payment));
    if (enEfectivo <= 0) return;
    const salida = redondearAPesos(Math.min(amount, enEfectivo));

    const session = await this.cajaAbierta(
      manager,
      businessId,
      payment.branchId,
      true,
      "reembolsar en efectivo"
    );
    if (!session) return;

    await manager.getRepository(CashMovementEntity).save(
      manager.getRepository(CashMovementEntity).create({
        cashSessionId: session.id,
        type: CashMovementType.OUT,
        amount: salida,
        concept: `Reembolso ${payment.id}`,
        method: PaymentMethod.CASH,
        paymentId: payment.id,
        registeredBy: refundedBy,
      })
    );
  }

  /** Lo que ya salió del cajón en devoluciones de este cobro. */
  private async efectivoYaDevuelto(
    manager: EntityManager,
    payment: PaymentEntity
  ): Promise<number> {
    const salidas = await manager.getRepository(CashMovementEntity).find({
      where: {
        paymentId: payment.id,
        type: CashMovementType.OUT,
        concept: `Reembolso ${payment.id}`,
      },
    });
    return salidas.reduce((suma, salida) => suma + Number(salida.amount), 0);
  }

  /** Lo que entro en efectivo en un cobro, mirando sus lineas. */
  private async efectivoDelCobro(
    manager: EntityManager,
    payment: PaymentEntity
  ): Promise<number> {
    const lineas = await manager.getRepository(PaymentSplitEntity).find({
      where: { paymentId: payment.id },
    });
    return lineas
      .filter((linea) => linea.method === PaymentMethod.CASH)
      .reduce((suma, linea) => suma + Number(linea.amount), 0);
  }

  /** Lista los pagos del negocio con filtros (método, estado, rango de fechas) y paginación. */
  async findByBusiness(
    businessId: string,
    filters: {
      method?: PaymentMethod;
      status?: PaymentStatus;
      from?: string;
      to?: string;
      branchId?: string;
      sinFactura?: boolean;
    },
    pagination: PaginateParams
  ): Promise<IPaginatedResponse<PaymentEntity>> {
    const qb = this.repo
      .createQueryBuilder("p")
      .where("p.business_id = :businessId", { businessId })
      .orderBy("p.created_at", "DESC");

    if (filters.branchId) {
      qb.andWhere("p.branch_id = :branchId", { branchId: filters.branchId });
    }
    if (filters.status) {
      qb.andWhere("p.status = :status", { status: filters.status });
    }
    if (filters.from && filters.to) {
      qb.andWhere("p.created_at BETWEEN :from AND :to", {
        from: new Date(filters.from),
        to: new Date(filters.to),
      });
    }
    // Un cobro repartido vale `MIXED` en su columna, asi que el filtro por medio
    // mira las lineas: una de ellas puede ser justo la que se busca.
    if (filters.method) {
      qb.andWhere(
        `(p.method = :method OR EXISTS (
            SELECT 1 FROM payment_splits s
            WHERE s.payment_id = p.id AND s.method = :method))`,
        { method: filters.method }
      );
    }
    // Una factura anulada deja el cobro libre para facturarlo otra vez.
    if (filters.sinFactura) {
      qb.andWhere(
        `NOT EXISTS (
            SELECT 1 FROM invoices i
            WHERE i.payment_id = p.id AND i.status <> :anulada)`,
        { anulada: InvoiceStatus.CANCELLED }
      );
    }

    return paginarQueryBuilder(qb, pagination);
  }

  /** Obtiene un pago del negocio por id; lanza 404 si no existe. */
  async findById(id: string, businessId: string): Promise<PaymentEntity> {
    const payment = await this.repo.findOne({ where: { id, businessId } });
    if (!payment) throw new NotFoundException("Pago no encontrado");
    return payment;
  }

  /**
   * Resumen de los cobros completados de un dia, desglosado por medio. Sale de
   * las lineas del reparto y no de `payments.method`, que en un cobro repartido
   * vale `MIXED`; cada medio aporta su parte proporcional y el total cuadra.
   */
  async getDailySummary(businessId: string, date: string, branchId?: string) {
    // El día va de medianoche a medianoche en el huso del negocio, con el fin
    // exclusivo.
    const zona = await this.zonas.de(businessId);
    const start = instanteDe(zona, date, "00:00");
    const end = instanteDe(zona, diaSiguiente(date), "00:00");

    const cobros = await this.repo
      .createQueryBuilder("p")
      .leftJoinAndSelect("p.splits", "s")
      .where("p.business_id = :businessId", { businessId })
      .andWhere("p.status IN (:...estados)", {
        estados: [PaymentStatus.COMPLETED, PaymentStatus.PARTIALLY_REFUNDED],
      })
      .andWhere("p.created_at >= :start AND p.created_at < :end", {
        start,
        end,
      })
      .andWhere(branchId ? "p.branch_id = :branchId" : "TRUE", { branchId })
      .getMany();

    const byMethod: Record<string, number> = {};
    let total = 0;

    for (const cobro of cobros) {
      // De un cobro devuelto en parte cuenta lo que se quedó el negocio.
      const importe = pendienteDeDevolver(cobro);
      total += importe;

      const lineas = cobro.splits?.length
        ? cobro.splits
        : [{ method: cobro.method, amount: importe }];
      const ventas = repartirProporcional(
        importe,
        lineas.map((linea) => Number(linea.amount))
      );

      lineas.forEach((linea, i) => {
        byMethod[linea.method] = (byMethod[linea.method] ?? 0) + ventas[i];
      });
    }

    return { date, total, count: cobros.length, byMethod };
  }

  /**
   * Corrige un cobro ya registrado: importe, metodo, referencia o notas. Solo
   * mientras la caja que lo recogio siga abierta: con el arqueo firmado,
   * reescribir el importe lo descuadraria hacia atras y la via es la devolucion.
   */
  async correctPayment(
    id: string,
    businessId: string,
    cambios: {
      amount?: number;
      method?: PaymentMethod;
      reference?: string;
      notes?: string;
      reason: string;
      editedBy: string;
    }
  ): Promise<PaymentEntity> {
    const leido = await this.findById(id, businessId);
    this.exigirCorregible(leido);
    const zona = await this.zonas.de(businessId);

    return this.dataSource.transaction(async (manager) => {
      // Con la fila bloqueada: una devolución a la vez no puede cambiarla
      // entre la comprobación y la escritura.
      const payment = await this.bloquearCobro(manager, id, businessId);
      this.exigirCorregible(payment);

      const importeAnterior = Number(payment.amount);
      const importeNuevo = cambios.amount ?? importeAnterior;
      const metodoNuevo = cambios.method ?? payment.method;
      const diaDelCobro = fechaDeHoyEn(zona, payment.createdAt);

      await this.ajustarCajaDeLaCorreccion(
        manager,
        businessId,
        payment,
        importeNuevo,
        metodoNuevo,
        cambios.editedBy
      );

      // La linea del cobro es de donde leen la caja y el arqueo: se corrige
      // con el.
      await manager.getRepository(PaymentSplitEntity).update(
        { paymentId: id },
        {
          amount: importeNuevo + Number(payment.propina),
          method: metodoNuevo,
        }
      );

      await manager.getRepository(PaymentEntity).update(
        { id, businessId },
        {
          amount: importeNuevo,
          method: metodoNuevo,
          reference: cambios.reference ?? payment.reference,
          notes: cambios.notes ?? payment.notes,
          editedAt: new Date(),
          editedBy: cambios.editedBy,
          editReason: cambios.reason,
        }
      );

      // Quien agrega ingresos ya sumo el importe viejo: necesita la diferencia
      // y el dia del cobro original, no el dia en que se corrige.
      if (importeNuevo !== importeAnterior) {
        await this.outbox.enqueue(manager, {
          eventType: EventNames.PAYMENT_PAYMENT_CORRECTED,
          aggregateType: "payment",
          aggregateId: payment.id,
          payload: {
            paymentId: payment.id,
            businessId,
            date: diaDelCobro,
            previousAmount: importeAnterior,
            amount: importeNuevo,
            difference: importeNuevo - importeAnterior,
            method: metodoNuevo,
            reason: cambios.reason,
            editedBy: cambios.editedBy,
          },
        });
      }

      return manager.getRepository(PaymentEntity).findOneOrFail({
        where: { id, businessId },
      });
    });
  }

  /**
   * Deja la caja contando lo mismo que el cobro corregido. El movimiento solo
   * se toca si su sesion sigue abierta; si ya se arqueo, la correccion no
   * procede.
   */
  private async ajustarCajaDeLaCorreccion(
    manager: EntityManager,
    businessId: string,
    payment: PaymentEntity,
    importeNuevo: number,
    metodoNuevo: PaymentMethod,
    editedBy: string
  ): Promise<void> {
    const movimientos = manager.getRepository(CashMovementEntity);
    const movimiento = await movimientos.findOne({
      where: { paymentId: payment.id, type: CashMovementType.IN },
    });

    if (movimiento) {
      const sesion = await manager.getRepository(CashSessionEntity).findOne({
        where: { id: movimiento.cashSessionId },
        lock: { mode: "pessimistic_write" },
      });
      if (sesion?.closedAt) {
        throw new BadRequestException(
          "Este cobro entró en una caja que ya se cerró: para corregirlo, registra una devolución"
        );
      }

      // El dinero deja de pasar por el cajón: el movimiento sobra. Se puede
      // borrar sin falsear nada porque la sesión aún no se ha arqueado.
      if (metodoNuevo !== PaymentMethod.CASH) {
        await movimientos.delete({ id: movimiento.id });
        return;
      }

      await movimientos.update(
        { id: movimiento.id },
        { amount: importeNuevo, method: metodoNuevo }
      );
      return;
    }

    // No habia movimiento porque el cobro no era en efectivo; si ahora lo es,
    // el dinero entra al cajon y la caja tiene que recogerlo.
    if (metodoNuevo === PaymentMethod.CASH) {
      const sesion = await this.cajaAbierta(
        manager,
        businessId,
        payment.branchId,
        true,
        "corregir un cobro a efectivo"
      );
      if (!sesion) return;
      await movimientos.save(
        movimientos.create({
          cashSessionId: sesion.id,
          type: CashMovementType.IN,
          amount: importeNuevo,
          concept: "Corrección de cobro",
          method: metodoNuevo,
          paymentId: payment.id,
          registeredBy: editedBy,
        })
      );
    }
  }

  /**
   * Reembolsa un pago completado, total o parcialmente, con un UPDATE
   * condicionado al estado y anotando en `refundedBy` quien lo autorizo.
   */
  async refundPayment(
    id: string,
    businessId: string,
    options: { reason?: string; refundAmount?: number; refundedBy: string }
  ): Promise<PaymentEntity> {
    const finalReason = options.reason || "Reembolso solicitado";
    const zona = await this.zonas.de(businessId);

    return this.dataSource.transaction(async (manager) => {
      // Con la fila bloqueada, dos devoluciones (o una devolución y una
      // corrección) se aplican una detrás de otra y la segunda ve lo que dejó
      // la primera.
      const payment = await this.bloquearCobro(manager, id, businessId);
      this.exigirDevolvible(payment);
      this.validateRefundWindow(payment);
      const finalAmount = this.calculateRefundAmount(
        payment,
        options.refundAmount
      );

      const refunded = await this.applyRefund(manager, payment, {
        amount: finalAmount,
        reason: finalReason,
        refundedBy: options.refundedBy,
      });
      await this.registrarSalidaEnCaja(
        manager,
        businessId,
        payment,
        finalAmount,
        options.refundedBy
      );
      await this.enqueueRefundEvent(manager, refunded, {
        refundAmount: finalAmount,
        reason: finalReason,
        businessId,
        date: fechaDeHoyEn(zona, payment.createdAt),
      });
      return refunded;
    });
  }

  /** Lee el cobro dentro de la transacción con bloqueo de escritura; 404 si no es del negocio. */
  private async bloquearCobro(
    manager: EntityManager,
    id: string,
    businessId: string
  ): Promise<PaymentEntity> {
    const payment = await manager.getRepository(PaymentEntity).findOne({
      where: { id, businessId },
      lock: { mode: "pessimistic_write" },
    });
    if (!payment) throw new NotFoundException("Pago no encontrado");
    return payment;
  }

  /**
   * Solo se corrige un cobro completado (uno devuelto, aunque sea en parte, ya
   * no) y de un solo medio: esta via corrige un importe y un medio, que es lo
   * que el formulario ofrece. Un cobro repartido tiene varias partes y varios
   * movimientos de caja, y reescribirlo desde aqui dejaria el arqueo contando
   * otra cosa.
   */
  private exigirCorregible(
    payment: PaymentEntity
  ): asserts payment is PaymentEntity & { method: PaymentMethod } {
    if (payment.status !== PaymentStatus.COMPLETED) {
      throw new BadRequestException(
        `Solo se puede corregir un cobro completado. Estado actual: ${payment.status}`
      );
    }
    if (payment.method === METODO_MIXTO) {
      throw new BadRequestException(
        "Un cobro repartido entre varios medios no se corrige: registra una devolución y vuelve a cobrarlo"
      );
    }
  }

  /** Se devuelve un cobro completado o devuelto en parte. */
  private exigirDevolvible(payment: PaymentEntity): void {
    if (!ESTADOS_DEVOLVIBLES.includes(payment.status)) {
      throw new BadRequestException(
        payment.status === PaymentStatus.REFUNDED
          ? "Este cobro ya se devolvió entero"
          : `Solo se pueden reembolsar pagos completados. Estado actual: ${payment.status}`
      );
    }
  }

  /** Verifica que el pago siga dentro de la ventana de reembolso. */
  private validateRefundWindow(payment: PaymentEntity): void {
    const refundWindowMs = REFUND_WINDOW_DAYS * 24 * 60 * 60 * 1000;
    if (Date.now() - payment.createdAt.getTime() > refundWindowMs) {
      throw new BadRequestException(
        `El periodo de reembolso de ${REFUND_WINDOW_DAYS} días ha expirado`
      );
    }
  }

  /** Lo que se devuelve ahora: lo pedido, o todo lo que queda si no se pide nada. */
  private calculateRefundAmount(
    payment: PaymentEntity,
    requested?: number
  ): number {
    const pendiente = pendienteDeDevolver(payment);
    const amount = requested ?? pendiente;
    if (amount <= 0 || amount > pendiente) {
      throw new BadRequestException(
        `El monto del reembolso debe ser mayor a 0 y no pasar de lo que queda por devolver ($${pendiente})`
      );
    }
    return amount;
  }

  /**
   * Acumula la devolución en el cobro. Pasa a REFUNDED cuando ya se devolvió
   * todo y a PARTIALLY_REFUNDED mientras quede algo. Motivo, fecha y autor son
   * los de la última devolución; el detalle de cada una queda en su evento y,
   * si salió efectivo, en su movimiento de caja.
   */
  private async applyRefund(
    manager: EntityManager,
    payment: PaymentEntity,
    data: { amount: number; reason: string; refundedBy: string }
  ): Promise<PaymentEntity> {
    const total = redondearAPesos(
      Number(payment.refundAmount ?? 0) + data.amount
    );
    const cambios = {
      status:
        total >= Number(payment.amount)
          ? PaymentStatus.REFUNDED
          : PaymentStatus.PARTIALLY_REFUNDED,
      refundedAt: new Date(),
      refundAmount: total,
      refundReason: data.reason,
      refundedBy: data.refundedBy,
    };
    await manager
      .getRepository(PaymentEntity)
      .update({ id: payment.id, businessId: payment.businessId }, cambios);
    return Object.assign(payment, cambios);
  }

  /** Encola el evento PAYMENT_REFUND_PROCESSED dentro de la transacción del reembolso. */
  private async enqueueRefundEvent(
    manager: EntityManager,
    cobro: PaymentEntity,
    devolucion: {
      refundAmount: number;
      reason: string;
      businessId: string;
      date: string;
    }
  ): Promise<void> {
    const payload: RefundProcessedPayload = {
      paymentId: cobro.id,
      businessId: devolucion.businessId,
      clientId: cobro.clientId,
      appointmentId: cobro.appointmentId,
      originalAmount: Number(cobro.amount),
      refundAmount: devolucion.refundAmount,
      reason: devolucion.reason,
      refundedAt: cobro.refundedAt,
      date: devolucion.date,
    };
    await this.outbox.enqueue(manager, {
      eventType: EventNames.PAYMENT_REFUND_PROCESSED,
      aggregateType: "payment",
      aggregateId: cobro.id,
      payload: { ...payload },
    });
  }
}

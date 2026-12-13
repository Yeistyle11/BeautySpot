"use client";
import { useState, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { DetalleDeCita } from "@/components/detalle-de-cita";
import { SemanaEnLista } from "@/components/semana-en-lista";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { timeToMinutes } from "@beautyspot/shared-utils";
import {
  franjaDeHoras,
  franjaDeJornada,
  type HorarioDelNegocio,
} from "@/lib/franja-horaria";
import {
  desplazarDia,
  esDiaCerrado,
  fechasDeLaSemana,
  formatTime,
  toLocalDateKey,
} from "@/lib/utils";
import { getAppointmentStatus } from "@/lib/status";
import { useEsEscritorio } from "@/lib/use-punto-de-ruptura";
import type { Appointment } from "@/app/dashboard/appointments/schemas";
import type { BloqueoDeAgenda } from "@/components/day-view";

/** Bloqueo tal como llega a la semana: con el dia al que pertenece. */
export type BloqueoDeLaSemana = BloqueoDeAgenda & { date: string };

interface CalendarViewProps {
  appointments: Appointment[];
  /** Dia abierto en la pagina; se pinta la semana que lo contiene. */
  date: string;
  onDateChange: (date: string) => void;
  onComplete: (appt: Appointment) => void;
  onConfirm: (id: string) => void;
  onCancel: (id: string) => void;
  onNoShow: (id: string) => void;
  canConfirm: boolean;
  /** Si se da, solo se ofrecen las acciones en las citas que devuelve true. */
  puedeOperar?: (cita: Appointment) => boolean;
  canCancel: boolean;
  /** Nombre de cada cliente por id; las citas solo traen el identificador. */
  clientNames: Record<string, string>;
  /** Bloqueos de la semana, para pintarlos sobre la rejilla. */
  bloqueos?: BloqueoDeLaSemana[];
  /** Nombre de cada profesional por id, para decir de quien es el bloqueo. */
  nombresDeProfesional?: Record<string, string>;
  /** Dias de la semana (0 domingo … 6 sabado) en los que el negocio abre. */
  diasAbiertos?: number[];
  /** Horario del negocio, para que la rejilla llegue hasta donde se atiende. */
  horarios?: HorarioDelNegocio[];
}

const DAYS_ES = ["Lun", "Mar", "Mie", "Jue", "Vie", "Sab", "Dom"];

/**
 * Vista semanal de la agenda: reparte las citas por dia y franja horaria, y
 * abre el detalle de la elegida con sus acciones. En movil la rejilla se
 * cambia por la lista de los siete dias.
 */
export function CalendarView({
  appointments,
  date,
  onDateChange,
  onComplete,
  onConfirm,
  onCancel,
  onNoShow,
  canConfirm,
  puedeOperar,
  canCancel,
  clientNames,
  bloqueos = [],
  nombresDeProfesional = {},
  diasAbiertos,
  horarios,
}: CalendarViewProps) {
  // Se guarda el id y no la cita: el detalle tiene que reflejar el estado que
  // acaba de revalidar SWR, no la copia que habia al hacer clic.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedAppt = appointments.find((a) => a.id === selectedId) ?? null;
  const esEscritorio = useEsEscritorio();
  const elegir = (id: string) => setSelectedId(selectedId === id ? null : id);

  // La semana sale del dia que la pagina tiene abierto y no de un contador
  // propio: con el suyo, cambiar de vista perdia el dia que se estaba mirando.
  const weekDates = useMemo(() => fechasDeLaSemana(date), [date]);

  const todayKey = toLocalDateKey(new Date());

  // Todo lo que hay que poder pintar: la jornada del negocio y ademas las citas
  // y bloqueos que caigan fuera de ella.
  const todasLasHoras = useMemo(
    () =>
      franjaDeHoras(
        [
          ...appointments.map((a) => ({
            inicio: a.startTime,
            fin: a.endTime,
          })),
          ...bloqueos.map((b) => ({ inicio: b.startTime, fin: b.endTime })),
        ],
        horarios
      ),
    [appointments, bloqueos, horarios]
  );

  // Indice por dia y hora de inicio: la rejilla son 84 celdas y sin el cada una
  // recorreria la lista entera de citas.
  const appointmentsByHour = useMemo(() => {
    const map: Record<string, Appointment[]> = {};
    appointments.forEach((a) => {
      const hora = parseInt(a.startTime.split(":")[0]);
      const clave = `${a.date}-${hora}`;
      if (!map[clave]) map[clave] = [];
      map[clave].push(a);
    });
    return map;
  }, [appointments]);

  // Bloqueos por dia y hora: uno de 14:00 a 16:00 sale en las dos franjas.
  const bloqueosPorHora = useMemo(() => {
    const mapa: Record<string, BloqueoDeLaSemana[]> = {};
    for (const bloqueo of bloqueos) {
      const desde = Math.floor(timeToMinutes(bloqueo.startTime) / 60);
      const hasta = Math.ceil(timeToMinutes(bloqueo.endTime) / 60);
      for (let hora = desde; hora < hasta; hora++) {
        const clave = `${bloqueo.date}-${hora}`;
        (mapa[clave] ??= []).push(bloqueo);
      }
    }
    return mapa;
  }, [bloqueos]);

  // La jornada del negocio mas las horas de fuera que tengan algo; las filas
  // vacias se pliegan.
  const jornada = useMemo(() => franjaDeJornada(horarios), [horarios]);
  const [verTodo, setVerTodo] = useState(false);

  // Solo cuenta lo que cae en los siete dias que se pintan.
  const conContenido = useMemo(() => {
    const horasConAlgo = new Set<number>();
    for (const mapa of [appointmentsByHour, bloqueosPorHora]) {
      for (const [clave, valor] of Object.entries(mapa)) {
        if (!valor.length) continue;
        const corte = clave.lastIndexOf("-");
        if (!weekDates.includes(clave.slice(0, corte))) continue;
        horasConAlgo.add(Number(clave.slice(corte + 1)));
      }
    }
    return horasConAlgo;
  }, [appointmentsByHour, bloqueosPorHora, weekDates]);

  const visibles = useMemo(
    () =>
      todasLasHoras.filter((h) => jornada.includes(h) || conContenido.has(h)),
    [todasLasHoras, jornada, conContenido]
  );
  const horas = verTodo ? todasLasHoras : visibles;
  const plegadas = todasLasHoras.length - visibles.length;

  const prevWeek = () => onDateChange(desplazarDia(date, -7));
  const nextWeek = () => onDateChange(desplazarDia(date, 7));
  const thisWeek = () => onDateChange(todayKey);

  const isCurrentWeek = weekDates.includes(todayKey);
  const comoDia = (fecha: string, opciones: Intl.DateTimeFormatOptions) =>
    new Date(`${fecha}T12:00:00`).toLocaleDateString("es-CO", opciones);
  const weekLabel = `${comoDia(weekDates[0], { day: "numeric", month: "short" })} - ${comoDia(weekDates[6], { day: "numeric", month: "short", year: "numeric" })}`;

  const detalle = selectedAppt && (
    <DetalleDeCita
      cita={selectedAppt}
      cliente={clientNames[selectedAppt.clientId] || "Cliente"}
      servicios={selectedAppt.appointmentServices
        .map((s) => s.serviceName)
        .join(", ")}
      canConfirm={canConfirm && (puedeOperar?.(selectedAppt) ?? true)}
      canCancel={canCancel}
      onComplete={onComplete}
      onConfirm={onConfirm}
      onCancel={onCancel}
      onNoShow={onNoShow}
    />
  );

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            onClick={prevWeek}
            aria-label="Semana anterior"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          {!isCurrentWeek && (
            <Button variant="ghost" size="sm" onClick={thisWeek}>
              Hoy
            </Button>
          )}
          <Button
            variant="outline"
            size="icon"
            onClick={nextWeek}
            aria-label="Semana siguiente"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
          <span className="ml-2 min-w-0 truncate text-sm font-medium">
            {weekLabel}
          </span>
        </div>
      </div>

      {!esEscritorio ? (
        <SemanaEnLista
          dias={weekDates}
          hoy={todayKey}
          appointments={appointments}
          bloqueos={bloqueos}
          clientNames={clientNames}
          nombresDeProfesional={nombresDeProfesional}
          diasAbiertos={diasAbiertos}
          seleccionadaId={selectedId}
          onSeleccionar={elegir}
          detalle={detalle}
        />
      ) : (
        <>
          {/* La rejilla se desplaza sola, con su propio scroll. */}
          <div className="max-h-[70dvh] overflow-auto">
            <div className="min-w-[700px]">
              {/* Cabecera fija con los siete dias. */}
              <div className="bg-background sticky top-0 z-20 grid grid-cols-[60px_repeat(7,1fr)] border-b">
                <div className="text-muted-foreground bg-background sticky left-0 p-2 text-center text-xs">
                  Hora
                </div>
                {weekDates.map((d, i) => {
                  const isToday = d === todayKey;
                  return (
                    <div
                      key={d}
                      className={`p-2 text-center ${isToday ? "bg-primary/5" : ""}`}
                    >
                      <p className="text-muted-foreground text-xs">
                        {DAYS_ES[i]}
                      </p>
                      <p
                        className={`text-sm font-semibold ${isToday ? "text-primary" : ""}`}
                      >
                        {Number(d.slice(8))}
                      </p>
                      {esDiaCerrado(d, diasAbiertos) && (
                        <p className="text-muted-foreground text-[10px] uppercase">
                          Cerrado
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              {horas.map((hour) => (
                <div
                  key={hour}
                  className="border-border/50 grid grid-cols-[60px_repeat(7,1fr)] border-b"
                >
                  {/* Las horas se quedan a la vista al desplazar los dias. */}
                  <div className="text-muted-foreground bg-background sticky left-0 z-10 p-1 text-center text-xs">
                    {formatTime(`${String(hour).padStart(2, "0")}:00`)}
                  </div>
                  {weekDates.map((d) => {
                    const hourAppts = appointmentsByHour[`${d}-${hour}`] || [];
                    const hourBloqueos = bloqueosPorHora[`${d}-${hour}`] ?? [];

                    return (
                      <div
                        key={d}
                        className={`relative min-h-[48px] p-0.5 ${
                          esDiaCerrado(d, diasAbiertos) ? "bg-muted/40" : ""
                        }`}
                      >
                        {/* Los bloqueos se pintan delante de las citas. */}
                        {hourBloqueos.map((bloqueo) => (
                          <p
                            key={bloqueo.id}
                            className="text-muted-foreground bg-muted-foreground/20 border-muted-foreground/40 mb-0.5 truncate rounded-sm border border-dashed px-1.5 py-0.5 text-xs"
                            title={`${bloqueo.reason || "Agenda bloqueada"} · ${
                              nombresDeProfesional[bloqueo.professionalId] ??
                              "profesional"
                            } · ${formatTime(bloqueo.startTime)} - ${formatTime(
                              bloqueo.endTime
                            )}`}
                          >
                            {bloqueo.reason || "Bloqueado"}
                          </p>
                        ))}
                        {hourAppts.map((appt) => {
                          const colorClass = getAppointmentStatus(
                            appt.status
                          ).calendarColor;
                          return (
                            <button
                              key={appt.id}
                              onClick={() => elegir(appt.id)}
                              aria-pressed={selectedId === appt.id}
                              className={`w-full cursor-pointer rounded-sm border px-1.5 py-0.5 text-left text-xs ${colorClass} ${selectedId === appt.id ? "ring-primary ring-2" : ""}`}
                            >
                              <p className="truncate font-medium">
                                {clientNames[appt.clientId] || "Cliente"}
                              </p>
                              <p className="truncate opacity-70">
                                {formatTime(appt.startTime)} ·{" "}
                                {appt.appointmentServices[0]?.serviceName ||
                                  "Servicio"}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>

          {plegadas > 0 && (
            <button
              type="button"
              onClick={() => setVerTodo((v) => !v)}
              className="text-muted-foreground hover:text-foreground focus-visible:ring-ring mt-2 rounded-lg px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2"
            >
              {verTodo
                ? "Ocultar las horas sin actividad"
                : `Mostrar ${plegadas} ${plegadas === 1 ? "hora" : "horas"} fuera del horario`}
            </button>
          )}

          {detalle}
        </>
      )}
    </div>
  );
}

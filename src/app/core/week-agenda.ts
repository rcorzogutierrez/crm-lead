import { addDays, dayDiff, startOfDay } from './dates';
import { FollowUp } from './models';
import { Range, dayParam, weekStart } from './reports';

/** Una acción en la semana: pendiente (vencida si su día ya pasó) o hecha. */
export interface WeekItem {
  fu: FollowUp;
  done: boolean;
  /** Pendiente de un día que ya pasó. */
  late: boolean;
}

/** Un día de la semana con sus acciones en orden de hora. */
export interface WeekDay {
  date: Date;
  /** "AAAA-MM-DD", para abrir ese día en la agenda. */
  key: string;
  isToday: boolean;
  isPast: boolean;
  /** Lo que se ve (pendientes, y también las hechas si se piden), por hora. */
  items: WeekItem[];
  /** Lo que se ve, agrupado por hora (0–23). */
  byHour: Map<number, WeekItem[]>;
  /** Cuántas se ven. */
  total: number;
  /** Hechas ese día (se cuentan aunque no se vean). */
  done: number;
  /** Pendientes de un día que ya pasó. */
  late: number;
}

export interface WeekAgenda {
  range: Range;
  days: WeekDay[];
  /** Horas que pinta la rejilla: de 8 a 19, ampliadas si hay acciones fuera de ese horario. */
  hours: number[];
  total: number;
  done: number;
  late: number;
  /** El día con más acciones (null si la semana está vacía). */
  peak: WeekDay | null;
}

/** Lunes a lunes de la semana que contiene `d`. */
export function weekOf(d: Date): Range {
  const start = weekStart(d);
  return { start, end: addDays(start, 7) };
}

/**
 * Agenda de la semana (lunes a domingo): cada día con sus acciones por hora. Función pura sobre los
 * follow-ups pendientes (en memoria) y los hechos de la semana (consulta en vivo). Con `includeDone` en
 * falso, los hechos solo se cuentan aparte (`done`), como en el mes.
 */
export function weekAgenda(
  week: Date,
  pending: readonly FollowUp[],
  done: readonly FollowUp[],
  now: Date,
  includeDone = true,
): WeekAgenda {
  const range = weekOf(week);
  const today = startOfDay(now);
  const inRange = (f: FollowUp) => f.dueAt >= range.start && f.dueAt < range.end;
  const byTime = (a: WeekItem, b: WeekItem) => a.fu.dueAt.getTime() - b.fu.dueAt.getTime();

  const days: WeekDay[] = [];
  for (let i = 0; i < 7; i++) {
    const date = addDays(range.start, i);
    const key = dayParam(date);
    const diff = dayDiff(today, date);
    const sameDay = (f: FollowUp) => inRange(f) && dayParam(f.dueAt) === key;
    const p = pending.filter(sameDay).map((fu) => ({ fu, done: false, late: diff < 0 }));
    const d = done.filter(sameDay).map((fu) => ({ fu, done: true, late: false }));
    const items = (includeDone ? [...p, ...d] : p).sort(byTime);
    const byHour = new Map<number, WeekItem[]>();
    for (const it of items) {
      const h = it.fu.dueAt.getHours();
      byHour.set(h, [...(byHour.get(h) ?? []), it]);
    }
    days.push({
      date,
      key,
      isToday: diff === 0,
      isPast: diff < 0,
      items,
      byHour,
      total: items.length,
      done: d.length,
      late: diff < 0 ? p.length : 0,
    });
  }

  const shown = days.flatMap((d) => d.items.map((it) => it.fu.dueAt.getHours()));
  const from = Math.min(8, ...shown);
  const to = Math.max(19, ...shown);
  const hours = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const peak = days.reduce<WeekDay | null>(
    (p, d) => (d.total && (!p || d.total > p.total) ? d : p),
    null,
  );
  return {
    range,
    days,
    hours,
    total: days.reduce((s, d) => s + d.total, 0),
    done: days.reduce((s, d) => s + d.done, 0),
    late: days.reduce((s, d) => s + d.late, 0),
    peak,
  };
}

/** Tramo de la rejilla al que se puede soltar o mover una acción: cada 15 minutos. */
export const SLOT_MINUTES = 15;

/** Inicio del tramo `quarter` (0–3) de la hora `hour` del día `day`. */
export function slotAt(day: Date, hour: number, quarter: number): Date {
  const d = startOfDay(day);
  d.setHours(hour, Math.max(0, Math.min(3, quarter)) * SLOT_MINUTES, 0, 0);
  return d;
}

/** Tramo (0–3) bajo el puntero, por su altura dentro de la celda de la hora. */
export function quarterOf(offsetY: number, height: number): number {
  if (height <= 0) return 0;
  return Math.max(0, Math.min(3, Math.floor((offsetY / height) * 4)));
}

/**
 * ¿Se puede soltar en ese tramo? No en uno que ya terminó: se puede elegir el tramo en curso (las 10:15
 * a las 10:20), nunca uno anterior.
 */
export function slotOpen(at: Date, now: Date): boolean {
  return at.getTime() + SLOT_MINUTES * 60_000 > now.getTime();
}

/** La misma acción movida unos minutos (± tramos) o días, conservando su hora. */
export function shiftDue(due: Date, minutes: number, days = 0): Date {
  const d = addDays(due, days);
  d.setTime(d.getTime() + minutes * 60_000);
  return d;
}

/** Un cambio de hora de una acción. */
export interface Move {
  fu: FollowUp;
  dueAt: Date;
}

/** ¿Hay en la hora dos o más acciones pendientes a la misma hora y minuto? Entonces se pueden repartir. */
export function crowded(items: readonly WeekItem[]): boolean {
  const seen = new Set<number>();
  for (const it of items) {
    if (it.done) continue;
    const t = Math.floor(it.fu.dueAt.getTime() / 60_000);
    if (seen.has(t)) return true;
    seen.add(t);
  }
  return false;
}

/**
 * Reparte las acciones pendientes de una hora cada 15 minutos (:00, :15, :30, :45), en el orden en que
 * estaban. Con más de cuatro, el paso se acorta (múltiplo de 5 min) para que sigan cabiendo en la hora.
 * Devuelve solo las que cambian.
 */
export function spreadHour(items: readonly WeekItem[], day: Date, hour: number): Move[] {
  const pending = items.filter((it) => !it.done).map((it) => it.fu);
  const n = pending.length;
  const step = n <= 4 ? SLOT_MINUTES : Math.max(5, Math.floor(60 / n / 5) * 5);
  const start = slotAt(day, hour, 0).getTime();
  return pending
    .map((fu, i) => ({ fu, dueAt: new Date(start + i * step * 60_000) }))
    .filter((m) => m.dueAt.getTime() !== m.fu.dueAt.getTime());
}

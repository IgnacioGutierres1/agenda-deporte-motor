/**
 * Vista de calendario mensual: grilla de semanas (lunes primero) y eventos de cada día en la zona del usuario.
 * Lógica pura (sin Vue ni Pinia).
 */
import { DateTime } from 'luxon';
import { localDate, type MotorEvent, type ScheduleFile, type Series, type Session } from '@dm/shared';
import { seriesSort } from './grid.ts';

/** Iniciales de los días, de lunes a domingo. */
export const WEEKDAY_INITIALS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

export interface MonthDay {
  /** YYYY-MM-DD */
  date: string;
  /** Número de día (1–31). */
  day: number;
  /** Es del mes que se está mirando (los de los bordes completan la primera y la última semana). */
  inMonth: boolean;
}

/** "2026-11" a partir de una fecha YYYY-MM-DD. */
export function monthOf(date: string): string {
  return date.slice(0, 7);
}

/** Mes corrido `delta` meses: shiftMonth("2026-12", 1) → "2027-01". */
export function shiftMonth(month: string, delta: number): string {
  return DateTime.fromISO(`${month}-01`).plus({ months: delta }).toFormat('yyyy-LL');
}

/** "Noviembre 2026" */
export function monthTitle(month: string): string {
  const s = DateTime.fromISO(`${month}-01`).setLocale('es-AR').toFormat('LLLL yyyy');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Semanas del mes, de lunes a domingo, completando con los días del mes anterior y del siguiente. */
export function monthWeeks(month: string): MonthDay[][] {
  const first = DateTime.fromISO(`${month}-01`);
  const start = first.minus({ days: first.weekday - 1 });
  const last = first.endOf('month');
  const end = last.plus({ days: 7 - last.weekday });
  const weeks: MonthDay[][] = [];
  for (let d = start; d <= end; d = d.plus({ days: 1 })) {
    if (d.weekday === 1) weeks.push([]);
    weeks[weeks.length - 1]!.push({ date: d.toISODate()!, day: d.day, inMonth: d.month === first.month });
  }
  return weeks;
}

/** Un evento en un día del calendario. */
export interface CalendarEntry {
  event: MotorEvent;
  series: Series;
  /** Sesiones con horario que empiezan ese día (en la zona del usuario), en orden. Vacío: día sin horarios. */
  sessions: Session[];
}

/** Fechas YYYY-MM-DD de `from` a `to`, inclusive. */
function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = DateTime.fromISO(from); d.toISODate()! <= to; d = d.plus({ days: 1 })) out.push(d.toISODate()!);
  return out;
}

/**
 * Eventos de cada día entre `from` y `to` (inclusive), de las categorías visibles.
 * Un evento con cronograma aparece los días en que tiene sesiones (en la zona del usuario: una carrera de
 * madrugada cae en el día que corresponde acá); uno sin horarios (a confirmar, o un rally raid sin horas de
 * largada), todos los días de su fecha.
 * En cada día van primero los que tienen horario (por la hora de su primera sesión) y después los de día completo.
 */
export function calendarEntries(
  schedule: ScheduleFile | null,
  from: string,
  to: string,
  zone: string,
  isVisible: (series: Series) => boolean,
): Map<string, CalendarEntry[]> {
  const out = new Map<string, CalendarEntry[]>();
  if (!schedule) return out;
  const series = new Map(schedule.series.map((s) => [s.id, s]));
  const sessionsByEvent = new Map<string, Session[]>();
  for (const session of schedule.sessions) {
    const list = sessionsByEvent.get(session.eventId);
    if (list) list.push(session);
    else sessionsByEvent.set(session.eventId, [session]);
  }
  const push = (date: string, entry: CalendarEntry) => {
    const list = out.get(date);
    if (list) list.push(entry);
    else out.set(date, [entry]);
  };

  for (const event of schedule.events) {
    const s = series.get(event.seriesId);
    if (!s || !isVisible(s)) continue;
    const sessions = sessionsByEvent.get(event.id) ?? [];
    if (sessions.length) {
      const byDate = new Map<string, Session[]>();
      for (const session of sessions) {
        const date = localDate(session.startUtc, zone);
        if (date < from || date > to) continue;
        const list = byDate.get(date);
        if (list) list.push(session);
        else byDate.set(date, [session]);
      }
      for (const [date, list] of byDate) {
        push(date, { event, series: s, sessions: list.sort((a, b) => a.startUtc.localeCompare(b.startUtc)) });
      }
      continue;
    }
    if (event.dateEnd < from || event.dateStart > to) continue;
    const start = event.dateStart < from ? from : event.dateStart;
    const end = event.dateEnd > to ? to : event.dateEnd;
    for (const date of datesBetween(start, end)) push(date, { event, series: s, sessions: [] });
  }

  for (const list of out.values()) {
    list.sort((a, b) => {
      const sa = a.sessions[0]?.startUtc;
      const sb = b.sessions[0]?.startUtc;
      if (sa && sb) return sa.localeCompare(sb) || seriesSort(a.series, b.series);
      if (sa || sb) return sa ? -1 : 1;
      return seriesSort(a.series, b.series);
    });
  }
  return out;
}

/** Categorías distintas de un día, en el orden de sus eventos (para los puntitos de color de la grilla). */
export function daySeries(entries: CalendarEntry[] | undefined): Series[] {
  const seen = new Map<string, Series>();
  for (const e of entries ?? []) if (!seen.has(e.series.id)) seen.set(e.series.id, e.series);
  return [...seen.values()];
}

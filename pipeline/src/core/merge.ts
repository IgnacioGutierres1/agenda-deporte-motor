import type { MotorEvent, ScheduleFile, Series, SeriesStatus, Session, TimetableCoverage } from '@dm/shared';
import { seasonOver } from './season.ts';
import type { ScheduleChunk } from './types.ts';

export type SeriesOutcome =
  | { kind: 'ok'; chunk: ScheduleChunk }
  | { kind: 'error'; error: Error }
  | { kind: 'disabled' };

export interface MergeResult {
  events: MotorEvent[];
  sessions: Session[];
  statuses: SeriesStatus[];
}

/**
 * Fusiona lo leído en esta corrida con la corrida anterior:
 * - Serie OK: se reemplazan sus eventos/sesiones; si un horario cambió se marca changedAt/previousStartUtc;
 *   se conserva hasResults de las sesiones ya existentes. Si la lectura trae solo la temporada que viene, se
 *   conservan además las fechas con resultados de la que terminó (ver keepFinishedSeason).
 * - Serie con error: se conservan sus datos anteriores y queda en estado "stale" (o "error" si no había nada).
 * - Serie desactivada: no se publica.
 */
/** Un modelo de respaldo (no Gemini) que trae menos de esta fracción de las fechas anteriores no las reemplaza. */
const BACKUP_MIN_SHARE = 0.75;

/**
 * Si el calendario de esta corrida lo leyó un modelo de IA de respaldo (Groq…) y trae bastantes menos fechas que
 * la corrida anterior, es más probable que haya leído mal (p. ej. 4 de las 10 imágenes del calendario de Turismo
 * Pista) que que se hayan cancelado fechas: se conservan las anteriores y la serie queda "desactualizada".
 * Devuelve el motivo, o null si la lectura se puede usar.
 */
export function backupShrink(seriesId: string, chunk: ScheduleChunk, previous: ScheduleFile | null): string | null {
  const fresh = chunk.events;
  const model = fresh.find((e) => e.source.method === 'ia' && e.source.model)?.source.model;
  if (!model || /^gemini/i.test(model) || model.split(' + ').every((m) => /^gemini/i.test(m))) return null;
  // Solo contra fechas de los mismos años (al cambiar de temporada la cantidad no se compara).
  const years = new Set(fresh.map((e) => e.dateStart.slice(0, 4)));
  const old = (previous?.events ?? []).filter((e) => e.seriesId === seriesId && years.has(e.dateStart.slice(0, 4)));
  if (old.length < 3 || fresh.length >= old.length * BACKUP_MIN_SHARE) return null;
  return `Lectura con modelo de respaldo (${model}) incompleta: ${fresh.length} de ${old.length} fechas; se conservan las anteriores`;
}

const shiftDay = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Las fechas de una temporada terminada no se conservan más que esto (por si la siguiente nunca empieza). */
const KEEP_FINISHED_DAYS = 400;

/**
 * Fechas ya corridas con resultados que la lectura nueva ya no trae porque pasó a la temporada siguiente (el 1 de
 * enero, o cuando el sitio cambia de calendario). Se conservan hasta que termina la primera fecha de la nueva: si no,
 * los resultados, "Últimas carreras" y las estadísticas desaparecían durante toda la pretemporada. En plena
 * temporada no se conserva nada: un evento que el calendario deja de mostrar se cambió o se canceló.
 */
export function keepFinishedSeason(
  seriesId: string,
  chunk: ScheduleChunk,
  previous: ScheduleFile | null,
  today: string,
): { events: MotorEvent[]; sessions: Session[] } {
  const started = chunk.events.some((e) => e.kind !== 'test' && e.dateEnd < today);
  if (started || !previous) return { events: [], sessions: [] };
  const fresh = new Set(chunk.events.map((e) => e.id));
  const oldest = shiftDay(today, -KEEP_FINISHED_DAYS);
  const withResults = new Set(previous.sessions.filter((s) => s.seriesId === seriesId && s.hasResults).map((s) => s.eventId));
  const events = previous.events.filter(
    (e) => e.seriesId === seriesId && !fresh.has(e.id) && withResults.has(e.id) && e.dateEnd < today && e.dateEnd >= oldest,
  );
  const kept = new Set(events.map((e) => e.id));
  return { events, sessions: previous.sessions.filter((s) => kept.has(s.eventId)) };
}

/** "A", "A y B", "A, B y C". */
const listNames = (names: string[]) => (names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} y ${names.at(-1)}`);

/**
 * Cobertura de cronogramas de una serie leída bien: de las fechas dentro del horizonte (el mismo que usa el flujo
 * genérico para buscar cronogramas: desde ayer hasta horizonDays días adelante), cuántas tienen sesiones. Si falta
 * alguno, el motivo legible ("todavía no publicó" o "no se pudo leer", según lo informe el lector). Un test sin
 * horarios no cuenta como faltante: casi nunca se publican.
 * null si no hay fechas en el horizonte.
 */
export function timetableCoverage(
  chunk: ScheduleChunk,
  todayIso: string,
  horizonDays: number,
): { timetables: TimetableCoverage; message?: string } | null {
  const today = todayIso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) return null;
  const from = shiftDay(today, -1);
  const to = shiftDay(today, horizonDays);
  const withSessions = new Set(chunk.sessions.map((x) => x.eventId));
  const due = chunk.events.filter((e) => e.dateEnd >= from && e.dateStart <= to && (e.kind !== 'test' || withSessions.has(e.id)));
  if (due.length === 0) return null;
  const missing = due.filter((e) => !withSessions.has(e.id));
  const timetables = { found: due.length - missing.length, due: due.length };
  if (missing.length === 0) return { timetables };
  const reasons = new Map((chunk.missingTimetables ?? []).map((m) => [m.eventId, m.reason]));
  const unreadable = missing.filter((e) => reasons.get(e.id) === 'ilegible').map((e) => e.name);
  const unpublished = missing.filter((e) => reasons.get(e.id) !== 'ilegible').map((e) => e.name);
  const parts = [
    ...(unpublished.length ? [`El organizador todavía no publicó el cronograma de ${listNames(unpublished)}`] : []),
    ...(unreadable.length ? [`No se pudo leer el cronograma de ${listNames(unreadable)}`] : []),
  ];
  return { timetables, message: `${parts.join('. ')}.` };
}

export function mergeRun(
  series: Series[],
  outcomes: Map<string, SeriesOutcome>,
  previous: ScheduleFile | null,
  previousStatus: Map<string, SeriesStatus>,
  nowIso: string,
  horizonDays = 21,
): MergeResult {
  const prevSessions = new Map((previous?.sessions ?? []).map((s) => [s.id, s]));
  const events: MotorEvent[] = [];
  const sessions: Session[] = [];
  const statuses: SeriesStatus[] = [];

  for (const s of series) {
    const outcome = outcomes.get(s.id) ?? { kind: 'disabled' as const };
    const prevStatus = previousStatus.get(s.id);
    const sourceUrl = s.officialUrls[0];
    const standingsAvailable = prevStatus?.standingsAvailable ?? false;

    if (outcome.kind === 'disabled') {
      statuses.push({ seriesId: s.id, state: 'disabled', lastAttempt: nowIso, sourceUrl, standingsAvailable });
      continue;
    }

    const shrunk = outcome.kind === 'ok' ? backupShrink(s.id, outcome.chunk, previous) : null;
    if (outcome.kind === 'error' || shrunk) {
      const reason = outcome.kind === 'error' ? outcome.error.message : shrunk!;
      const oldEvents = (previous?.events ?? []).filter((e) => e.seriesId === s.id);
      // Año nuevo con la temporada anterior terminada: lo más probable es que todavía no haya calendario.
      const year = nowIso.slice(0, 4);
      const waiting = seasonOver(oldEvents, nowIso.slice(0, 10)) && oldEvents.every((e) => e.dateStart.slice(0, 4) < year);
      const oldSessions = (previous?.sessions ?? []).filter((x) => x.seriesId === s.id);
      events.push(...oldEvents);
      sessions.push(...oldSessions);
      statuses.push({
        seriesId: s.id,
        state: oldEvents.length > 0 ? 'stale' : 'error',
        lastAttempt: nowIso,
        ...(prevStatus?.lastSuccess ? { lastSuccess: prevStatus.lastSuccess } : {}),
        message: waiting ? `El calendario ${year} todavía no está publicado o no se pudo leer (${reason})` : reason,
        sourceUrl,
        standingsAvailable,
      });
      continue;
    }

    const kept = keepFinishedSeason(s.id, outcome.chunk, previous, nowIso.slice(0, 10));
    events.push(...outcome.chunk.events, ...kept.events);
    sessions.push(...kept.sessions);
    for (const fresh of outcome.chunk.sessions) {
      const old = prevSessions.get(fresh.id);
      const merged: Session = { ...fresh, hasResults: fresh.hasResults || (old?.hasResults ?? false) };
      if (old && old.startUtc !== fresh.startUtc) {
        merged.changedAt = nowIso;
        merged.previousStartUtc = old.startUtc;
      } else if (old?.changedAt) {
        merged.changedAt = old.changedAt;
        if (old.previousStartUtc) merged.previousStartUtc = old.previousStartUtc;
      }
      sessions.push(merged);
    }
    const coverage = timetableCoverage(outcome.chunk, nowIso, horizonDays);
    statuses.push({
      seriesId: s.id,
      state: 'ok',
      lastAttempt: nowIso,
      lastSuccess: nowIso,
      ...(coverage?.message ? { message: coverage.message } : {}),
      sourceUrl,
      standingsAvailable,
      ...(coverage ? { timetables: coverage.timetables } : {}),
    });
  }

  events.sort((a, b) => a.dateStart.localeCompare(b.dateStart) || a.seriesId.localeCompare(b.seriesId));
  sessions.sort((a, b) => a.startUtc.localeCompare(b.startUtc) || a.seriesId.localeCompare(b.seriesId));
  return { events, sessions, statuses };
}

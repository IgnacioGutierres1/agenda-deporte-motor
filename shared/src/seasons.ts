/**
 * A qué temporada pertenece cada evento. El año solo no alcanza: la Asian Le Mans 2026 va de noviembre de 2026 a
 * febrero de 2027. Lo usan la app (Contexto) y el pipeline (estadísticas) para no mezclar temporadas.
 */
import type { MotorEvent } from './types.ts';

/** Lo que hace falta de un evento para ubicar su temporada. */
export type SeasonEvent = Pick<MotorEvent, 'id' | 'seriesId' | 'dateStart' | 'round' | 'kind'>;

const DAY_MS = 86_400_000;
/** Pausa que solo hay entre temporadas (para las que cruzan el año y vuelven a empezar el mismo año que terminan). */
const OFF_SEASON_DAYS = 120;

const byDate = (a: SeasonEvent, b: SeasonEvent) => a.dateStart.localeCompare(b.dateStart) || (a.round ?? 0) - (b.round ?? 0);

/**
 * true si `next` abre otra temporada: la numeración vuelve atrás y además cambió el año o hubo una pausa larga. Que
 * vuelva atrás no alcanza: una fecha postergada se corre después de otras con número más alto (la 3 de Super GT 2026
 * se corrió después de la 7) y a veces el calendario repite un número (TC Mouras 2026 tiene dos "Fecha 7").
 */
function startsSeason(last: SeasonEvent, next: SeasonEvent): boolean {
  if (next.round! > last.round!) return false;
  if (next.dateStart.slice(0, 4) !== last.dateStart.slice(0, 4)) return true;
  return Date.parse(next.dateStart) - Date.parse(last.dateStart) > OFF_SEASON_DAYS * DAY_MS;
}

/**
 * Eventos de la misma temporada que `event`, ordenados por fecha. Si la categoría numera sus fechas, la temporada es
 * la tira de eventos numerados hasta que la numeración vuelve a empezar (ver startsSeason); los eventos sin número
 * quedan afuera. Si no numera ninguna, es el año calendario. Los test nunca son una fecha.
 */
export function seasonEvents<T extends SeasonEvent>(events: readonly T[], event: SeasonEvent): T[] {
  const own = events.filter((e) => e.seriesId === event.seriesId && e.kind !== 'test').sort(byDate);
  const numbered = own.filter((e) => e.round !== undefined);
  if (!numbered.length) return own.filter((e) => e.dateStart.slice(0, 4) === event.dateStart.slice(0, 4));
  if (event.round === undefined) return [];
  const seasons: T[][] = [];
  let current: T[] = [];
  for (const e of numbered) {
    const last = current[current.length - 1];
    if (last && startsSeason(last, e)) {
      seasons.push(current);
      current = [];
    }
    current.push(e);
  }
  if (current.length) seasons.push(current);
  return seasons.find((s) => s.some((e) => e.id === event.id)) ?? [];
}

/**
 * Temporada de un evento: el año de la primera fecha de su campeonato. Es el mismo año que llevan la tabla
 * (StandingsFile.season) y el plantel (RosterFile.season): si no coincide, son de otra temporada.
 */
export function eventSeason(events: readonly SeasonEvent[], event: SeasonEvent): number {
  return Number((seasonEvents(events, event)[0] ?? event).dateStart.slice(0, 4));
}

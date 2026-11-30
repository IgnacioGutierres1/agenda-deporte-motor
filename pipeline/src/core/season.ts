/**
 * Temporadas: URL con el año de la temporada y lectura de la temporada siguiente.
 *
 * - En config/series.default.json una URL oficial puede llevar `{season}` (p. ej.
 *   https://www.fiawec.com/en/season/{season}); se reemplaza al leer la serie por la temporada que se está leyendo.
 *   Las URL sin `{season}` quedan tal cual (compatibilidad con la config de siempre y con las series del usuario).
 * - Cuando la temporada en curso de una serie ya terminó (ningún evento por delante), además se lee la siguiente
 *   (si el sitio oficial ya la publica) y se publican sus eventos junto a los de la temporada terminada. Los ids
 *   de los eventos llevan la temporada del evento (ver builders.ts), así que el 1 de enero, cuando esa temporada
 *   pasa a ser la "en curso", los eventos conservan su id (y sus sesiones, avisos y resultados).
 * - Si el sitio ya reemplazó la temporada terminada por la siguiente (IGTC, noviembre de 2026), la terminada sale de
 *   la corrida anterior y se lee la siguiente (ver storedSeason).
 * - Al empezar el año, un calendario que repite las fechas del año anterior se rechaza (ver repeatsLastSeason).
 * - Los resultados de la temporada terminada siguen publicados hasta que se corre la primera fecha de la nueva (ver
 *   keepFinishedSeason en merge.ts).
 */
import type { MotorEvent, Series } from '@dm/shared';
import type { Adapter, AdapterContext, ScheduleChunk } from './types.ts';

/** Marcador de temporada en las URL de la config. */
export const SEASON_TOKEN = '{season}';

/** URL con `{season}` reemplazado por el año de la temporada. */
export function seasonUrl(url: string, season: number): string {
  return url.split(SEASON_TOKEN).join(String(season));
}

/** true si la URL lleva el marcador de temporada. */
export function hasSeasonToken(url: string): boolean {
  return url.includes(SEASON_TOKEN);
}

/** Serie con sus URL (oficiales y de inscriptos) resueltas para la temporada. Sin marcadores, devuelve la misma. */
export function seriesForSeason(series: Series, season: number): Series {
  const urls = [...series.officialUrls, ...(series.rosterUrls ?? [])];
  if (!urls.some(hasSeasonToken)) return series;
  return {
    ...series,
    officialUrls: series.officialUrls.map((u) => seasonUrl(u, season)),
    ...(series.rosterUrls ? { rosterUrls: series.rosterUrls.map((u) => seasonUrl(u, season)) } : {}),
  };
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Fechas del campeonato: los test no cuentan para saber cuándo termina la temporada (hay después de la última). */
const isRound = (e: Pick<MotorEvent, 'kind'>) => e.kind !== 'test';

/** true si la temporada leída ya terminó: tiene fechas (sin contar los test) y ninguna termina hoy o después. */
export function seasonOver(events: Pick<MotorEvent, 'dateEnd' | 'kind'>[], today: string): boolean {
  const rounds = events.filter(isRound);
  return rounds.length > 0 && rounds.every((e) => e.dateEnd < today);
}

/** Cuántos eventos de `fresh` repiten día y mes (de inicio y fin) de alguno de `old`. */
function sameMonthDays(fresh: Pick<MotorEvent, 'dateStart' | 'dateEnd'>[], old: Pick<MotorEvent, 'dateStart' | 'dateEnd'>[]): number {
  const key = (e: Pick<MotorEvent, 'dateStart' | 'dateEnd'>) => `${e.dateStart.slice(5)}|${e.dateEnd.slice(5)}`;
  const days = new Set(old.map(key));
  return fresh.filter((e) => days.has(key(e))).length;
}

/**
 * El mismo control que acceptNextSeason, para cuando el año nuevo ya es la temporada en curso: si la mayoría de las
 * fechas leídas repiten día y mes de las del año anterior (guardadas en la corrida previa), el sitio todavía muestra
 * el calendario viejo, sin año, y el lector le puso el nuevo. Hacen falta al menos dos: una prueba que se corre una
 * vez por año (el Dakar) puede caer los mismos días. Devuelve el motivo, o null si la lectura se puede usar.
 */
export function repeatsLastSeason(fresh: MotorEvent[], previous: MotorEvent[], season: number): string | null {
  const ids = new Set(fresh.map((e) => e.id));
  const rounds = fresh.filter((e) => isRound(e) && e.dateStart.startsWith(String(season)));
  const last = previous.filter((e) => isRound(e) && !ids.has(e.id) && e.dateStart.startsWith(String(season - 1)));
  const copies = sameMonthDays(rounds, last);
  if (copies < 2 || copies * 2 < rounds.length) return null;
  return `${copies} de ${rounds.length} fechas repiten día y mes de ${season - 1}: el sitio todavía muestra ese calendario`;
}

/**
 * Temporada en curso según la corrida anterior, solo si ya terminó (no queda nada por releer de ella). Sirve cuando
 * el sitio ya la reemplazó por la siguiente. null si no hay nada guardado o si todavía falta alguna fecha: ahí un
 * error de lectura es un error de verdad.
 */
export function storedSeason(seriesId: string, ctx: Pick<AdapterContext, 'previous' | 'season'>, today: string): ScheduleChunk | null {
  const events = (ctx.previous?.events ?? []).filter((e) => e.seriesId === seriesId && e.dateStart.startsWith(String(ctx.season)));
  if (!seasonOver(events, today)) return null;
  const ids = new Set(events.map((e) => e.id));
  return { events, sessions: (ctx.previous?.sessions ?? []).filter((s) => ids.has(s.eventId)) };
}

/**
 * Se queda con lo de la temporada siguiente que es de verdad nuevo y futuro:
 * - descarta eventos que ya estaban en la temporada en curso (mismo id), que ya pasaron o que empiezan antes de
 *   que termine la temporada en curso (su última fecha, sin contar los test);
 * - si la mayoría de los eventos repiten día y mes de un evento de la temporada en curso, el sitio no tiene la
 *   temporada siguiente y el lector le puso el año pedido al calendario actual (fechas sin año): se descarta todo.
 *   (Una carrera de fin de semana no cae los mismos días dos años seguidos: el día de la semana se corre.)
 * Devuelve lo aceptado y, si se descartó todo por lo anterior, el motivo.
 */
export function acceptNextSeason(
  current: ScheduleChunk,
  next: ScheduleChunk,
  today: string,
): { chunk: ScheduleChunk; rejected?: string } {
  const ids = new Set(current.events.map((e) => e.id));
  const lastEnd = current.events.filter(isRound).reduce((max, e) => (e.dateEnd > max ? e.dateEnd : max), '');
  const fresh = next.events.filter((e) => !ids.has(e.id) && e.dateEnd >= today && e.dateStart > lastEnd);
  const copies = sameMonthDays(fresh, current.events);
  if (fresh.length > 0 && copies * 2 >= fresh.length) {
    return {
      chunk: { events: [], sessions: [] },
      rejected: `${copies} de ${fresh.length} fechas repiten día y mes de la temporada terminada (el sitio todavía muestra ese calendario)`,
    };
  }
  const keep = new Set(fresh.map((e) => e.id));
  const stages = (next.stages ?? []).filter((f) => keep.has(f.eventId));
  return {
    chunk: {
      events: fresh,
      sessions: next.sessions.filter((s) => keep.has(s.eventId)),
      ...(stages.length ? { stages } : {}),
    },
  };
}

/**
 * Lee el calendario de la serie y, si su temporada ya terminó, también el de la siguiente (ctx.season + 1, con
 * ctx.nextSeason = true). Si la siguiente todavía no está publicada (error, 404, calendario vacío) no pasa nada:
 * quedan solo los eventos de la temporada terminada. Los errores de la temporada en curso se propagan, salvo que ya
 * haya terminado y la siguiente sí se pueda leer (el sitio pasó de temporada). Los lectores que ignoran ctx.season
 * no se ven afectados: lo que devuelvan de más se descarta en
 * acceptNextSeason.
 */
export async function scheduleWithNextSeason(adapter: Adapter, series: Series, ctx: AdapterContext): Promise<ScheduleChunk> {
  const today = isoDay(ctx.now);
  let current: ScheduleChunk;
  let failure: unknown;
  try {
    current = await adapter.schedule(series, ctx);
    const repeated = repeatsLastSeason(current.events, (ctx.previous?.events ?? []).filter((e) => e.seriesId === series.id), ctx.season);
    if (repeated) throw new Error(`Calendario ${ctx.season} descartado: ${repeated}`);
  } catch (err) {
    const stored = storedSeason(series.id, ctx, today);
    if (!stored) throw err;
    current = stored;
    failure = err;
  }
  if (!seasonOver(current.events, today)) return current;

  const season = ctx.season + 1;
  let next: ScheduleChunk;
  try {
    next = await adapter.schedule(series, { ...ctx, season, nextSeason: true });
  } catch (err) {
    // Ni la temporada en curso ni la siguiente: es un error de la fuente, no un cambio de temporada.
    if (failure) throw failure;
    ctx.log.info(`Temporada ${season}: todavía sin calendario oficial (${err instanceof Error ? err.message : String(err)})`);
    return current;
  }
  const { chunk, rejected } = acceptNextSeason(current, next, today);
  if (failure) {
    if (chunk.events.length === 0) throw failure;
    ctx.log.info(`El sitio ya no muestra la temporada ${ctx.season} (terminada): se conserva la de la corrida anterior`);
  }
  if (rejected) ctx.log.warn(`Temporada ${season} descartada: ${rejected}`);
  else if (chunk.events.length === 0) ctx.log.info(`Temporada ${season}: todavía sin fechas publicadas`);
  else {
    const first = chunk.events.reduce((a, b) => (b.dateStart < a.dateStart ? b : a));
    ctx.log.info(`Temporada ${season}: ${chunk.events.length} eventos (desde el ${first.dateStart}); la ${ctx.season} ya terminó`);
  }
  const stages = [...(current.stages ?? []), ...(chunk.stages ?? [])];
  return {
    // Se conserva lo demás de la temporada en curso (cronogramas faltantes) y se suman los itinerarios de rally.
    ...current,
    events: [...current.events, ...chunk.events],
    sessions: [...current.sessions, ...chunk.sessions],
    ...(stages.length ? { stages } : {}),
  };
}

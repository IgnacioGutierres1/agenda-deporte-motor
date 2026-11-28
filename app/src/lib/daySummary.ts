/**
 * "Lo que pasó": resumen de las sesiones ya terminadas de un día (o del finde) con su resultado en una línea.
 * Lógica pura (sin Vue ni Pinia): la vista le pasa las sesiones del día y lo que ya bajó de results/.
 */
import type { EventResultsFile, ResultRow, SessionType } from '@dm/shared';
import type { GridItem } from './grid.ts';
import { hasClasses } from './classes.ts';
import { isRaceType, lapSeconds, podium, podiumLine, shortDriverName } from './podium.ts';
import { relativeDay, WEEKEND, type AgendaDay } from './agenda.ts';

/** Qué tan importante es la sesión para el resumen: carreras y clasificaciones van siempre; el resto, a pedido. */
export type SummaryKind = 'carrera' | 'clasificacion' | 'otra';

/**
 * - ok: hay resultado y `line` lo resume.
 * - cargando: el archivo de resultados se está descargando.
 * - pendiente: la sesión terminó pero el resultado todavía no está publicado (o no se pudo bajar).
 */
export type SummaryState = 'ok' | 'cargando' | 'pendiente';

export interface SummaryRow {
  item: GridItem;
  kind: SummaryKind;
  state: SummaryState;
  /** "1. Werner · 2. Santero · 3. Canapino", "Más rápido: Werner · 1:23.456" o '' si no hay resultado. */
  line: string;
}

/** Estado de descarga de un archivo de resultados (el mismo que guarda el store de resultados). */
export interface ResultsEntry {
  status: 'loading' | 'ok' | 'missing' | 'error';
  data?: EventResultsFile;
}

export function summaryKind(type: SessionType): SummaryKind {
  if (isRaceType(type)) return 'carrera';
  if (type === 'clasificacion') return 'clasificacion';
  return 'otra';
}

/** Clave del archivo de resultados de una sesión, como la usa el store ("serie/evento"). */
export function resultsKey(item: GridItem): string {
  return `${item.series.id}/${item.session.eventId}`;
}

/**
 * Sesiones que entran en el resumen: las terminadas con resultado publicado y, aunque todavía no tengan resultado,
 * las carreras y clasificaciones (para que se vea que ya se corrieron). Una práctica sin resultado no aporta nada.
 */
export function summaryCandidates(items: GridItem[]): GridItem[] {
  return items.filter((i) => i.finished && (i.session.hasResults || summaryKind(i.session.type) !== 'otra'));
}

/** Archivos de resultados que hay que bajar para armar el resumen (uno por evento, sin repetir). */
export function summaryResultsToLoad(items: GridItem[]): Array<{ seriesId: string; eventId: string }> {
  const seen = new Map<string, { seriesId: string; eventId: string }>();
  for (const i of summaryCandidates(items)) {
    if (!i.session.hasResults) continue;
    seen.set(resultsKey(i), { seriesId: i.series.id, eventId: i.session.eventId });
  }
  return [...seen.values()];
}

/** Resultado en una línea según el tipo de sesión. */
export function resultLine(kind: SummaryKind, rows: ResultRow[]): string {
  if (!rows.length) return '';
  if (kind !== 'otra' || hasClasses(rows)) return podiumLine(rows);
  // Práctica: el más rápido y su tiempo (si la fuente lo publica como tiempo de vuelta).
  const first = podium(rows)[0];
  if (!first) return '';
  const lap = [first.bestLap, first.time].find((t) => t && Number.isFinite(lapSeconds(t)));
  return `Más rápido: ${shortDriverName(first.driver)}${lap ? ` · ${lap.trim()}` : ''}`;
}

/** Filas del resumen, en orden de hora (las sesiones ya vienen ordenadas). */
export function buildDaySummary(items: GridItem[], results: Record<string, ResultsEntry | undefined>): SummaryRow[] {
  const out: SummaryRow[] = [];
  for (const item of summaryCandidates(items)) {
    const kind = summaryKind(item.session.type);
    if (!item.session.hasResults) {
      out.push({ item, kind, state: 'pendiente', line: '' });
      continue;
    }
    const entry = results[resultsKey(item)];
    if (!entry || entry.status === 'loading') {
      out.push({ item, kind, state: 'cargando', line: '' });
      continue;
    }
    const rows = entry.data?.sessions.find((s) => s.sessionId === item.session.id)?.rows ?? [];
    const line = resultLine(kind, rows);
    // Una práctica cuyo resultado no se pudo leer no aporta nada al resumen.
    if (!line && kind === 'otra') continue;
    out.push({ item, kind, state: line ? 'ok' : 'pendiente', line });
  }
  return out;
}

/** "Lo que pasó hoy", "Lo que pasó ayer", "Lo que pasó este finde", "Lo que pasó el sáb 7 nov". */
export function summaryTitle(day: AgendaDay, today: string, zone: string): string {
  if (day === WEEKEND) return 'Lo que pasó este finde';
  return `Lo que pasó ${relativeDay(day, today, zone)}`;
}

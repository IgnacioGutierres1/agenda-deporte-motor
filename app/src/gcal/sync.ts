/** Orquestación de carga, auditoría y corrección sobre la API de Calendar. */
import type { Period } from '@dm/shared';
import { auditCalendar, planFixes, type CalendarAuditResult, type CalendarEvent } from './audit.ts';
import type { CalendarApi } from './api.ts';
import type { ExpectedEvent } from './mapping.ts';

export type Progress = (done: number, total: number) => void;

export interface UploadReport {
  inserted: number;
  updated: number;
  failed: Array<{ expected: ExpectedEvent; error: string }>;
}

/**
 * Pedidos a Google en simultáneo durante una carga. De a uno, 50 sesiones tardan cerca de un minuto (medido con
 * una cuenta real: ~0,6 s por pedido), y en el celular la carga se corta si se sale de la app antes de que termine.
 * De a 3 tarda un tercio y sigue lejos del límite de Google (600 pedidos por minuto por usuario).
 */
export const UPLOAD_CONCURRENCY = 3;

/** Corre `task` sobre cada elemento, con hasta `limit` en simultáneo. `task` no debe rechazar. */
async function inParallel<T>(items: T[], limit: number, task: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      await task(items[index]!, index);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
}

export async function uploadEvents(
  api: CalendarApi,
  calendarId: string,
  expected: ExpectedEvent[],
  onProgress?: Progress,
  concurrency: number = UPLOAD_CONCURRENCY,
): Promise<UploadReport> {
  const report: UploadReport = { inserted: 0, updated: 0, failed: [] };
  const failed: Array<{ index: number; expected: ExpectedEvent; error: string }> = [];
  let done = 0;
  await inParallel(expected, concurrency, async (exp, index) => {
    try {
      const r = await api.upsertEvent(calendarId, exp.body);
      if (r === 'insertado') report.inserted++;
      else report.updated++;
    } catch (e) {
      failed.push({ index, expected: exp, error: (e as Error).message });
    }
    onProgress?.(++done, expected.length);
  });
  // En el orden de la grilla, no en el que fueron fallando.
  report.failed = failed.sort((a, b) => a.index - b.index).map(({ expected: exp, error }) => ({ expected: exp, error }));
  return report;
}

/** Rango de consulta: el período, ampliado para cubrir sesiones que lo cruzan. */
export function auditRange(period: Period, expected: ExpectedEvent[]): { timeMin: string; timeMax: string } {
  let timeMin = period.startUtc;
  let timeMax = period.endUtc;
  for (const e of expected) {
    if (e.startUtc < timeMin) timeMin = e.startUtc;
    if (e.endUtc > timeMax) timeMax = e.endUtc;
  }
  return { timeMin, timeMax };
}

export async function auditCalendarRemote(
  api: CalendarApi,
  calendarId: string,
  expected: ExpectedEvent[],
  period: Period,
  /** Lo que terminó antes de este momento no se exporta ni se ofrece borrar (ver auditCalendar). */
  now?: string,
): Promise<CalendarAuditResult> {
  const { timeMin, timeMax } = auditRange(period, expected);
  // Se amplía ±4 h para encontrar también eventos corridos (el típico +3 h).
  const pad = (iso: string, h: number) => new Date(new Date(iso).getTime() + h * 3_600_000).toISOString();
  const actual = await api.listEvents(calendarId, pad(timeMin, -4), pad(timeMax, 4));
  return auditCalendar(expected, actual, undefined, now);
}

export async function applyFixes(
  api: CalendarApi,
  calendarId: string,
  result: CalendarAuditResult,
  onProgress?: Progress,
): Promise<{ fixed: number; failed: string[] }> {
  const fixes = planFixes(result);
  const failed: Array<{ index: number; line: string }> = [];
  let fixed = 0;
  let done = 0;
  await inParallel(fixes, UPLOAD_CONCURRENCY, async (f, index) => {
    try {
      if (f.mode === 'update') await api.updateEvent(calendarId, f.eventId, f.body);
      else await api.upsertEvent(calendarId, f.body);
      fixed++;
    } catch (e) {
      failed.push({ index, line: `${f.row.expected.label}: ${(e as Error).message}` });
    }
    onProgress?.(++done, fixes.length);
  });
  return { fixed, failed: failed.sort((a, b) => a.index - b.index).map((f) => f.line) };
}

export async function deleteExtras(
  api: CalendarApi,
  calendarId: string,
  extras: CalendarEvent[],
): Promise<{ deleted: number; failed: string[] }> {
  const failed: string[] = [];
  let deleted = 0;
  for (const e of extras) {
    try {
      await api.deleteEvent(calendarId, e.id);
      deleted++;
    } catch (err) {
      failed.push(`${e.summary ?? e.id}: ${(err as Error).message}`);
    }
  }
  return { deleted, failed };
}

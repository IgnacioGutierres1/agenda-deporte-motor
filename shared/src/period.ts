import { DateTime } from 'luxon';
import { AR_TZ } from './time.ts';

/**
 * Las semanas van de lunes a domingo, no solo el fin de semana: hay test, prácticas, clasificaciones y carreras de
 * lunes a jueves (test de MotoGP, Indy 500, Le Mans, Baja 1000…).
 */
export type PeriodPreset = 'esta-semana' | 'esta-y-la-proxima' | 'proximo-mes' | 'personalizado';

export const PERIOD_LABELS: Record<PeriodPreset, string> = {
  'esta-semana': 'Esta semana',
  'esta-y-la-proxima': 'Esta y la próxima',
  'proximo-mes': 'Próximo mes',
  personalizado: 'Personalizado',
};

export interface Period {
  /** Inicio inclusivo, ISO UTC. */
  startUtc: string;
  /** Fin exclusivo, ISO UTC. */
  endUtc: string;
}

export interface PeriodOptions {
  zone?: string;
  /** Para "personalizado": fechas locales YYYY-MM-DD (ambas inclusivas). */
  from?: string;
  to?: string;
}

/**
 * Calcula el rango de un período relativo a `now`. La semana en curso va del lunes 00:00 al lunes siguiente
 * 00:00 en la zona elegida.
 */
export function resolvePeriod(
  preset: PeriodPreset,
  now: Date | string = new Date(),
  opts: PeriodOptions = {},
): Period {
  const zone = opts.zone ?? AR_TZ;
  const current =
    typeof now === 'string'
      ? DateTime.fromISO(now, { zone: 'utc' }).setZone(zone)
      : DateTime.fromJSDate(now).setZone(zone);
  const toPeriod = (a: DateTime, b: DateTime): Period => ({
    startUtc: a.toUTC().toISO({ suppressMilliseconds: true })!,
    endUtc: b.toUTC().toISO({ suppressMilliseconds: true })!,
  });
  const weeks = (n: number): Period => {
    const monday = current.startOf('week');
    return toPeriod(monday, monday.plus({ weeks: n }));
  };

  switch (preset) {
    case 'esta-semana':
      return weeks(1);
    case 'esta-y-la-proxima':
      return weeks(2);
    case 'proximo-mes': {
      const start = current.startOf('day');
      return toPeriod(start, start.plus({ months: 1 }));
    }
    case 'personalizado': {
      if (!opts.from || !opts.to) throw new Error('El período personalizado requiere "from" y "to".');
      const a = DateTime.fromISO(opts.from, { zone }).startOf('day');
      const b = DateTime.fromISO(opts.to, { zone }).startOf('day').plus({ days: 1 });
      if (!a.isValid || !b.isValid) throw new Error('Fechas inválidas en el período personalizado.');
      if (b <= a) throw new Error('La fecha "hasta" debe ser igual o posterior a "desde".');
      return toPeriod(a, b);
    }
  }
}

/** true si el intervalo [startUtc, endUtc) se superpone con el período. */
export function overlaps(period: Period, startUtc: string, endUtc: string): boolean {
  return startUtc < period.endUtc && endUtc > period.startUtc;
}

const DAY_MS = 86_400_000;
const MARGIN_MS = 15 * 3_600_000;

/**
 * true si un evento (fechas locales YYYY-MM-DD, inclusivas) cae dentro del período.
 * Los límites van sin milisegundos, igual que los del período: se comparan como texto y
 * "…T03:00:00.000Z" < "…T03:00:00Z" haría que un evento que empieza justo al terminar el día cuente para ese día.
 */
export function eventInPeriod(period: Period, dateStart: string, dateEnd: string, zone: string): boolean {
  // Descarte rápido sin luxon (la Agenda lo llama para cada evento): el día local empieza entre las
  // 14 h antes y las 12 h después de la medianoche UTC de esa fecha, así que con 15 h de margen alcanza.
  const lo = Date.parse(`${dateStart}T00:00:00Z`) - MARGIN_MS;
  const hi = Date.parse(`${dateEnd}T00:00:00Z`) + DAY_MS + MARGIN_MS;
  if (hi <= Date.parse(period.startUtc) || lo >= Date.parse(period.endUtc)) return false;
  const a = DateTime.fromISO(dateStart, { zone }).startOf('day').toUTC().toISO({ suppressMilliseconds: true })!;
  const b = DateTime.fromISO(dateEnd, { zone }).startOf('day').plus({ days: 1 }).toUTC().toISO({ suppressMilliseconds: true })!;
  return overlaps(period, a, b);
}

import { describe, expect, it } from 'vitest';
import type { ScheduleFile, Series, Source } from '@dm/shared';
import { classifySession, createBuilders } from '../src/core/builders.ts';
import { mergeSeries } from '../src/core/config.ts';
import { mergeRun } from '../src/core/merge.ts';
import { pendingResultSessions, retryAfterReaderFix } from '../src/core/results.ts';
import { appearsInDocument, coverSessionDays, validateSessions } from '../src/validate.ts';

const source: Source = {
  url: 'https://example.org/timetable',
  title: 'Timetable',
  kind: 'html',
  method: 'directo',
  fetchedAt: '2026-11-10T12:00:00Z',
};

const series: Series = {
  id: 'f2',
  name: 'FIA Fórmula 2',
  shortName: 'F2',
  group: 'f1-fia',
  officialUrls: ['https://www.fiaformula2.com/Calendar'],
  strategy: 'adapter',
  adapter: 'fia-junior',
  origin: 'default',
  enabled: true,
};

const build = createBuilders({ default: { carrera: 60 }, f2: { carrera: 55 } }, { f2: ['Disney+'] });
const event = build.event({
  series,
  season: 2026,
  key: 13,
  name: 'Qatar',
  round: 13,
  circuit: 'Lusail International Circuit',
  country: 'Qatar',
  tz: 'Asia/Qatar',
  dateStart: '2026-11-27',
  dateEnd: '2026-11-29',
  sessionsStatus: 'published',
  source,
});
const race = build.session({
  event,
  type: 'carrera',
  name: 'Feature Race',
  startUtc: '2026-11-29T10:00:00Z',
  localStartText: '13:00',
  source,
});

describe('builders', () => {
  it('estima el fin y usa la transmisión habitual cuando la fuente no la informa', () => {
    expect(race.endUtc).toBe('2026-11-29T10:55:00Z');
    expect(race.endEstimated).toBe(true);
    expect(race.broadcast).toEqual(['Disney+']);
    expect(race.broadcastIsDefault).toBe(true);
  });

  it('genera ids estables', () => {
    const again = build.session({ event, type: 'carrera', name: 'Feature Race', startUtc: '2026-11-29T11:00:00Z', source });
    expect(again.id).toBe(race.id);
  });

  it('clasifica nombres de sesión', () => {
    expect(classifySession('Free Practice 1')).toBe('practica');
    expect(classifySession('Sprint Qualifying')).toBe('clasificacion');
    expect(classifySession('Sprint Race')).toBe('sprint');
    expect(classifySession('FIA FR World Cup - Qualifying Race')).toBe('sprint');
    expect(classifySession('Shakedown')).toBe('practica');
    expect(classifySession('Feature Race')).toBe('carrera');
    expect(classifySession('Clasificación')).toBe('clasificacion');
    expect(classifySession('2ª Serie')).toBe('serie');
    expect(classifySession('Final')).toBe('carrera');
    expect(classifySession('Warm Up')).toBe('warmup');
  });
});

describe('validate', () => {
  it('descarta sesiones fuera de las fechas del evento y duplicadas', () => {
    const outside = { ...race, id: 'x', startUtc: '2026-12-05T10:00:00Z', endUtc: '2026-12-05T11:00:00Z' };
    const { valid, issues } = validateSessions([race, race, outside], [event]);
    expect(valid).toHaveLength(1);
    expect(issues.map((i) => i.reason)).toEqual([
      'Sesión duplicada',
      expect.stringContaining('no cae dentro'),
    ]);
  });

  it('acepta sesiones desde el lunes de la semana del evento, pero no del fin de semana anterior', () => {
    // `event` es de viernes a domingo: el calendario oficial solo dice el fin de semana.
    const start = new Date(`${event.dateStart}T12:00:00Z`);
    expect(start.getUTCDay()).toBe(5);
    const at = (days: number) => {
      const iso = new Date(start.getTime() + days * 86_400_000).toISOString().replace('.000Z', 'Z');
      return { ...race, id: `d${days}`, startUtc: iso, endUtc: iso.replace('T12', 'T13') };
    };
    const { valid, issues } = validateSessions([-5, -4, -3, -2, -1, 0, 3, 4].map(at), [event]);
    // Lunes a jueves entran; el domingo anterior (-5) no. Después del último día, 1 de margen (lunes, +3).
    expect(valid.map((s) => s.id)).toEqual(['d-4', 'd-3', 'd-2', 'd-1', 'd0', 'd3']);
    expect(issues.map((i) => i.sessionId)).toEqual(['d-5', 'd4']);
    // Un evento que empieza un lunes conserva el día de margen (husos horarios).
    const monday = { ...event, dateStart: at(-4).startUtc.slice(0, 10) };
    expect(validateSessions([at(-5)], [monday]).valid).toHaveLength(1);
  });

  it('las fechas del evento se amplían a los días en que tiene sesiones', () => {
    const day = (n: number) => new Date(Date.parse(`${event.dateStart}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    const session = (n: number) => ({ eventId: event.id, startUtc: `${day(n)}T12:00:00Z` });
    const [wide] = coverSessionDays([event], [session(0), session(-2)]);
    expect(wide).toEqual({ ...event, dateStart: day(-2) });
    expect(coverSessionDays([event], [session(0), session(3)])[0]).toEqual({ ...event, dateEnd: day(3) });
    // Nunca se achican, y sin sesiones quedan igual.
    expect(coverSessionDays([event], [session(1)])[0]).toBe(event);
    expect(coverSessionDays([event], [])[0]).toBe(event);
  });

  it('control literal: la hora debe figurar en el documento', () => {
    const doc = 'Sábado 28 | Clasificación 9.30 | Carrera 14:05 hs';
    expect(appearsInDocument('09:30', doc)).toBe(true);
    expect(appearsInDocument('14:05', doc)).toBe(true);
    expect(appearsInDocument('14:50', doc)).toBe(false);
    expect(appearsInDocument('Clasificacion', doc)).toBe(true);
    expect(appearsInDocument('4:05', doc)).toBe(false);
  });
});

describe('mergeRun', () => {
  const previous: ScheduleFile = {
    version: 1,
    generatedAt: '2026-11-09T12:00:00Z',
    series: [series],
    events: [event],
    sessions: [{ ...race, startUtc: '2026-11-29T09:00:00Z', endUtc: '2026-11-29T09:55:00Z', hasResults: false }],
  };

  it('marca cambios de horario', () => {
    const out = mergeRun(
      [series],
      new Map([['f2', { kind: 'ok', chunk: { events: [event], sessions: [race] } }]]),
      previous,
      new Map(),
      '2026-11-10T12:00:00Z',
    );
    expect(out.sessions[0]?.changedAt).toBe('2026-11-10T12:00:00Z');
    expect(out.sessions[0]?.previousStartUtc).toBe('2026-11-29T09:00:00Z');
    expect(out.statuses[0]?.state).toBe('ok');
  });

  it('cambio de año: los resultados de la temporada terminada siguen hasta que se corre la primera fecha nueva', () => {
    const old = (id: string, dateStart: string, dateEnd: string) => ({ ...event, id, dateStart, dateEnd });
    const ses = (eventId: string, hasResults: boolean) => ({ ...race, id: `s-${eventId}`, eventId, hasResults });
    const before = {
      version: 1 as const,
      generatedAt: 'x',
      series: [series],
      events: [
        old('viejisima', '2025-06-01', '2025-06-03'),
        old('sin-resultados', '2026-11-06', '2026-11-08'),
        old('ultima', '2026-12-04', '2026-12-06'),
      ],
      sessions: [ses('viejisima', true), ses('sin-resultados', false), ses('ultima', true)],
    };
    const test = { ...old('test', '2027-01-20', '2027-01-21'), kind: 'test' as const };
    const fresh = [test, old('nueva-1', '2027-03-05', '2027-03-07'), old('nueva-2', '2027-04-02', '2027-04-04')];
    const merge = (now: string, events = fresh) =>
      mergeRun([series], new Map([['f2', { kind: 'ok' as const, chunk: { events, sessions: [] } }]]), before, new Map(), now);

    const january = merge('2027-01-03T12:00:00Z');
    expect(january.events.map((e) => e.id)).toEqual(['ultima', 'test', 'nueva-1', 'nueva-2']);
    expect(january.sessions.map((s) => s.id)).toEqual(['s-ultima']);
    // Un test ya corrido no es la primera fecha, y durante esa fecha todavía se ve la temporada anterior.
    expect(merge('2027-02-10T12:00:00Z').events.map((e) => e.id)).toContain('ultima');
    expect(merge('2027-03-06T12:00:00Z').events.map((e) => e.id)).toContain('ultima');
    // Terminada la primera fecha, queda solo la temporada nueva.
    expect(merge('2027-03-08T12:00:00Z').events.map((e) => e.id)).toEqual(['test', 'nueva-1', 'nueva-2']);
    // En plena temporada, un evento que el calendario deja de mostrar no se conserva.
    expect(merge('2026-12-20T12:00:00Z', [old('otra', '2026-03-06', '2026-03-08')]).events.map((e) => e.id)).toEqual(['otra']);
  });

  it('año nuevo sin calendario: el mensaje dice que todavía no está publicado o no se pudo leer', () => {
    const failed = (now: string, events = [event]) =>
      mergeRun(
        [series],
        new Map([['f2', { kind: 'error' as const, error: new Error('HTTP 404') }]]),
        { version: 1, generatedAt: 'x', series: [series], events, sessions: [] },
        new Map(),
        now,
      ).statuses[0];
    expect(failed('2027-01-03T12:00:00Z')).toMatchObject({
      state: 'stale',
      message: 'El calendario 2027 todavía no está publicado o no se pudo leer (HTTP 404)',
    });
    // El mismo año, o con fechas del año nuevo ya leídas, es un error de la fuente.
    expect(failed('2026-12-20T12:00:00Z')!.message).toBe('HTTP 404');
    expect(failed('2027-01-03T12:00:00Z', [event, { ...event, id: 'n', dateStart: '2027-03-05', dateEnd: '2027-03-07' }])!.message).toBe('HTTP 404');
  });

  it('cobertura de cronogramas: fechas del horizonte con horarios y motivo legible de las que faltan', () => {
    const other = (key: number, name: string, dateStart: string, dateEnd: string) =>
      build.event({ series, season: 2026, key, name, circuit: name, country: 'Italy', tz: 'Europe/Rome', dateStart, dateEnd, sessionsStatus: 'pending', source: event.source });
    const monza = other(14, 'Monza', '2026-11-20', '2026-11-22');
    const imola = other(15, 'Imola', '2026-11-27', '2026-11-29');
    const far = other(16, 'Lejos', '2027-03-01', '2027-03-03');
    const chunk = {
      events: [event, monza, imola, far],
      sessions: [race],
      missingTimetables: [{ eventId: imola.id, reason: 'ilegible' as const }],
    };
    const out = mergeRun([series], new Map([['f2', { kind: 'ok', chunk }]]), null, new Map(), '2026-11-12T12:00:00Z', 21);
    expect(out.statuses[0]).toMatchObject({
      state: 'ok',
      timetables: { found: 1, due: 3 },
      message: 'El organizador todavía no publicó el cronograma de Monza. No se pudo leer el cronograma de Imola.',
    });
    // Sin fechas en el horizonte no hay métrica; con todas publicadas, métrica sin mensaje.
    const quiet = mergeRun([series], new Map([['f2', { kind: 'ok', chunk: { events: [far], sessions: [] } }]]), null, new Map(), '2026-11-12T12:00:00Z');
    expect(quiet.statuses[0]?.timetables).toBeUndefined();
    const full = mergeRun([series], new Map([['f2', { kind: 'ok', chunk: { events: [event], sessions: [race] } }]]), null, new Map(), '2026-11-12T12:00:00Z');
    expect(full.statuses[0]).toMatchObject({ timetables: { found: 1, due: 1 } });
    expect(full.statuses[0]?.message).toBeUndefined();
    // Un test sin horarios (casi nunca se publican) no cuenta como cronograma faltante.
    const test = { ...monza, id: 'test', kind: 'test' as const };
    const withTest = mergeRun([series], new Map([['f2', { kind: 'ok', chunk: { events: [event, test], sessions: [race] } }]]), null, new Map(), '2026-11-12T12:00:00Z');
    expect(withTest.statuses[0]).toMatchObject({ timetables: { found: 1, due: 1 } });
    expect(withTest.statuses[0]?.message).toBeUndefined();
  });

  it('ante un error conserva el último dato bueno como desactualizado', () => {
    const out = mergeRun(
      [series],
      new Map([['f2', { kind: 'error', error: new Error('HTTP 503') }]]),
      previous,
      new Map([['f2', { seriesId: 'f2', state: 'ok', lastAttempt: 'x', lastSuccess: '2026-11-09T12:00:00Z', standingsAvailable: true }]]),
      '2026-11-10T12:00:00Z',
    );
    expect(out.sessions).toHaveLength(1);
    expect(out.statuses[0]).toMatchObject({ state: 'stale', message: 'HTTP 503', lastSuccess: '2026-11-09T12:00:00Z' });
  });

  it('un modelo de respaldo que lee muchas menos fechas no reemplaza las anteriores', () => {
    const many = (n: number, model: string, method: 'ia' | 'directo' = 'ia') =>
      Array.from({ length: n }, (_, i) => ({
        ...event,
        id: `e${i}`,
        dateStart: `2026-0${(i % 9) + 1}-10`,
        dateEnd: `2026-0${(i % 9) + 1}-12`,
        source: { ...event.source, method, model },
      }));
    const prev: ScheduleFile = { ...previous, events: many(10, 'gemini-3.6-flash'), sessions: [] };
    const groq = mergeRun([series], new Map([['f2', { kind: 'ok', chunk: { events: many(4, 'groq/qwen/qwen3.8-27b'), sessions: [] } }]]), prev, new Map(), 'now');
    expect(groq.events).toHaveLength(10);
    expect(groq.statuses[0]).toMatchObject({ state: 'stale' });
    expect(groq.statuses[0]?.message).toContain('4 de 10 fechas');
    // Gemini, o un respaldo que lee casi todo, sí reemplaza.
    expect(mergeRun([series], new Map([['f2', { kind: 'ok', chunk: { events: many(4, 'gemini-3.6-flash'), sessions: [] } }]]), prev, new Map(), 'now').events).toHaveLength(4);
    expect(mergeRun([series], new Map([['f2', { kind: 'ok', chunk: { events: many(9, 'groq/openai/gpt-oss-120b'), sessions: [] } }]]), prev, new Map(), 'now').events).toHaveLength(9);
  });

  it('sin datos previos queda en error', () => {
    const out = mergeRun([series], new Map([['f2', { kind: 'error', error: new Error('x') }]]), null, new Map(), 'now');
    expect(out.statuses[0]?.state).toBe('error');
  });
});

describe('mergeSeries', () => {
  it('agrega, desactiva, fija y oculta', () => {
    const merged = mergeSeries(
      [series],
      {
        added: [{ id: 'formula-e', name: 'Fórmula E', shortName: 'FE', officialUrls: ['https://www.fiaformulae.com/'] }],
        disabled: ['f2'],
        pinned: ['euro-nascar'],
        hidden: ['gt4-europe'],
      },
      {
        version: 1,
        generatedAt: '2026-11-10T00:00:00Z',
        items: [
          { seriesId: 'euro-nascar', name: 'NASCAR Euro', officialUrl: 'https://www.euronascar.com/', firstSeen: '2026-11-01', source },
          { seriesId: 'gt4-europe', name: 'GT4 Europe', officialUrl: 'https://www.gt4-european-series.com/', firstSeen: '2026-11-01', source },
        ],
      },
    );
    expect(merged.find((s) => s.id === 'f2')?.enabled).toBe(false);
    expect(merged.find((s) => s.id === 'formula-e')).toMatchObject({ origin: 'user', strategy: 'generic', enabled: true });
    expect(merged.find((s) => s.id === 'euro-nascar')?.origin).toBe('user');
    expect(merged.find((s) => s.id === 'gt4-europe')).toBeUndefined();
  });
});

describe('pendingResultSessions', () => {
  it('incluye sesiones terminadas sin resultado y abandona las viejas tras 5 intentos', () => {
    const now = new Date('2026-12-10T00:00:00Z');
    const old = { ...race, id: 'old' };
    const recent = { ...race, id: 'recent', startUtc: '2026-12-09T10:00:00Z', endUtc: '2026-12-09T11:00:00Z' };
    const future = { ...race, id: 'future', startUtc: '2026-12-11T10:00:00Z', endUtc: '2026-12-11T11:00:00Z' };
    const pending = pendingResultSessions([old, recent, future], now, { old: { count: 5, last: 'x' } });
    expect(pending.map((s) => s.id)).toEqual(['recent']);
  });

  it('vuelve a intentar (dos veces) las sesiones abandonadas antes del arreglo del lector', () => {
    const now = new Date('2026-12-10T00:00:00Z');
    const before = { ...race, id: 'before' };
    const after = { ...race, id: 'after' };
    const attempts = {
      before: { count: 5, last: '2026-11-10T19:13:39.587Z' },
      after: { count: 5, last: '2026-11-20T00:00:00.000Z' },
      other: { count: 5, last: '2026-11-01T00:00:00.000Z' },
    };
    expect(retryAfterReaderFix(attempts, [before, after], '2026-11-12T12:00:00Z')).toBe(1);
    expect(attempts.before).toEqual({ count: 3, last: '2026-11-10T19:13:39.587Z' });
    expect(attempts.after.count).toBe(5);
    expect(attempts.other.count).toBe(5); // de otra serie: no se toca
    expect(pendingResultSessions([before, after], now, attempts).map((s) => s.id)).toEqual(['before']);
    // Tras un intento fallido con el lector nuevo, 'last' queda después del arreglo: no se reactiva otra vez.
    attempts.before = { count: 4, last: now.toISOString() };
    expect(retryAfterReaderFix(attempts, [before], '2026-11-12T12:00:00Z')).toBe(0);
  });
});

describe('runResultsForSeries', () => {
  it('las sesiones diferidas por la fuente (429) no gastan un intento', async () => {
    const { runResultsForSeries } = await import('../src/core/results.ts');
    const { testContext } = await import('./fakes.ts');
    const { fakeHttp } = await import('./fake-http.ts');
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const pathMod = await import('node:path');
    const a = { ...race, id: 'a' };
    const b = { ...race, id: 'b' };
    const adapter = {
      name: 'x',
      schedule: async () => ({ events: [], sessions: [] }),
      results: async () => ({ results: [], deferred: ['b'] }),
    };
    const attempts: Record<string, { count: number; last: string }> = {};
    const dir = mkdtempSync(pathMod.join(tmpdir(), 'dm-res-'));
    await runResultsForSeries(series, adapter, testContext(fakeHttp({}), '2026-12-10T00:00:00Z'), [event], [a, b], attempts, dir, true);
    expect(attempts.a?.count).toBe(1);
    expect(attempts.b).toBeUndefined();
  });
});

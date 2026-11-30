import { describe, expect, it } from 'vitest';
import { eventResultsFileSchema, sessionSchema, stableHash, standingsFileSchema, eventSchema, type Series } from '@dm/shared';
import { createContext } from '../src/core/context.ts';
import { createLogger } from '../src/core/log.ts';
import { pendingResultSessions } from '../src/core/results.ts';
import { scheduleWithNextSeason } from '../src/core/season.ts';
import { validateSessions } from '../src/validate.ts';
import {
  apiDateToUtc,
  describeSession,
  mapClassification,
  mapConditions,
  pdfClassification,
  MOTOGP_API,
  motogpAdapter,
  motogpRaceStatus,
  parseStandingsXml,
  testSessionName,
  titleCase,
} from '../src/adapters/motogp.ts';
import { readFileSync } from 'node:fs';
import { fixtureHttp } from './fixtures-http.ts';

const R = `${MOTOGP_API}/results`;
const SEASON = 'e88b4e43-2209-47aa-8e83-0e0b1cedde6e';
const QAT_RESULTS = '5a880aba-62c4-413c-bb2d-b721683dd064';
const MGP_CAT = 'e8c110ad-64aa-4e8e-8a86-f2f152f6a942';
const SEPANG_TEST = '9514d587-5f2e-485c-bf7f-ff3ffc4ccc7f';
const VALENCIA_TEST = '07de47da-64d3-4db8-b89e-ef945c0dae4d';

const routes = {
  [`${MOTOGP_API}/events?seasonYear=2026`]: 'motogp/events.json',
  [`${MOTOGP_API}/events?seasonYear=2027`]: 'motogp/events-2027.json',
  // Test de Sepang: la API responde "event_is_test" si se piden sus tiempos con test=false.
  [`${R}/categories?eventUuid=${SEPANG_TEST}`]: 'motogp/test-categories.json',
  [`${R}/sessions?eventUuid=${SEPANG_TEST}&categoryUuid=${MGP_CAT}`]: 'motogp/test-sessions.json',
  [`${R}/session/4c8b1e69-7f36-4134-befb-90f0f4db199a/classification?test=true`]: 'motogp/test-classification-fp1.json',
  [`${R}/seasons`]: 'motogp/results-seasons.json',
  [`${R}/events?seasonUuid=${SEASON}&isFinished=true`]: 'motogp/results-events.json',
  [`${R}/categories?eventUuid=${QAT_RESULTS}`]: 'motogp/results-categories.json',
  [`${R}/sessions?eventUuid=${QAT_RESULTS}&categoryUuid=${MGP_CAT}`]: 'motogp/results-sessions.json',
  [`${R}/session/67c2f209-bea0-47e9-9375-d7958fd4fe1d/classification?test=false`]: 'motogp/classification-rac.json',
  [`${R}/session/d1022c09-0af2-4e5d-b4ac-fba02562fb0c/classification?test=false`]: 'motogp/classification-fp1.json',
  [`${R}/standings?seasonUuid=${SEASON}&categoryUuid=${MGP_CAT}`]: 'motogp/standings.json',
  ['https://resources.motogp.com/files/results/2026/QAT/MotoGP/RAC/worldstanding.XML']: 'motogp/worldstanding.xml',
};

function series(id: string, shortName: string): Series {
  return {
    id,
    name: shortName,
    shortName,
    group: 'moto',
    officialUrls: ['https://www.motogp.com/en/calendar'],
    strategy: 'adapter',
    adapter: 'motogp',
    origin: 'default',
    enabled: true,
  };
}

function setup(now = '2026-11-10T12:00:00Z', table: Record<string, string> = routes) {
  const http = fixtureHttp(table);
  const ctx = createContext({
    now: new Date(now),
    http,
    log: createLogger('test', true),
    durations: { motogp: { carrera: 50, sprint: 30 } },
    broadcast: { motogp: ['ESPN'] },
  });
  return { http, ctx };
}

describe('MotoGP: helpers', () => {
  it('convierte fechas con offset sin dos puntos a UTC', () => {
    expect(apiDateToUtc('2026-11-06T14:45:00+0300')).toBe('2026-11-06T11:45:00Z');
    expect(apiDateToUtc('2026-11-20T09:00:00+0000')).toBe('2026-11-20T09:00:00Z');
  });
  it('nombra las sesiones en español', () => {
    expect(describeSession('FP1', 'Free Practice Nr. 1')).toEqual({ type: 'practica', name: 'Práctica Libre 1' });
    expect(describeSession('Q2', 'Qualifying Nr. 2')).toEqual({ type: 'clasificacion', name: 'Clasificación Q2' });
    expect(describeSession('SPR', 'Tissot Sprint')).toEqual({ type: 'sprint', name: 'Sprint' });
    expect(describeSession('WUP', 'Warm Up')).toEqual({ type: 'warmup', name: 'Warm Up' });
    expect(describeSession('RAC', 'Grand Prix')).toEqual({ type: 'carrera', name: 'Carrera' });
  });
  it('lleva los estados de carrera de la API a códigos cortos', () => {
    // "DISQUALIFIED" sin abreviar rompía la tabla de resultados en el teléfono (Moto2, Valencia 2026).
    expect(motogpRaceStatus('DISQUALIFIED')).toBe('DSQ');
    expect(motogpRaceStatus('NOTSTARTED')).toBe('DNS');
    expect(motogpRaceStatus('NOTONRESTARTGRID')).toBe('DNF');
    expect(motogpRaceStatus('OUTOFLAPS')).toBe('NC');
    expect(motogpRaceStatus('OUTSTND')).toBe('DNF');
    expect(motogpRaceStatus('')).toBe('DNF');
    expect(motogpRaceStatus('EXCLUDED')).toBe('EXCLUDED');
  });
  it('pasa el nombre del GP a formato título', () => {
    expect(titleCase('REPSOL GRAND PRIX OF PORTUGAL ')).toBe('Repsol Grand Prix of Portugal');
    expect(titleCase('PT GRAND PRIX OF THAILAND')).toBe('PT Grand Prix of Thailand');
  });
  it('lee equipos y constructores del XML (puntos x10)', () => {
    const tables = parseStandingsXml(
      '<worldstanding_team pos="1" team_name="Aprilia Racing" total_points="7285" />' +
        '<worldstanding_constructor pos="1" bike_name="Ducati" total_points="5690"></worldstanding_constructor>',
    );
    expect(tables).toEqual([
      { title: 'Equipos', rows: [{ pos: 1, name: 'Aprilia Racing', points: 728.5 }] },
      { title: 'Constructores', rows: [{ pos: 1, name: 'Ducati', points: 569 }] },
    ]);
  });
});

describe('MotoGP: horarios', () => {
  it('lee grandes premios y test, descarta presentaciones y filtra las sesiones por categoría', async () => {
    const { ctx } = setup();
    const gp = await motogpAdapter.schedule(series('motogp', 'MotoGP'), ctx);
    const m2 = await motogpAdapter.schedule(series('moto2', 'Moto2'), ctx);
    const m3 = await motogpAdapter.schedule(series('moto3', 'Moto3'), ctx);

    expect(gp.events.map((e) => [e.name, e.kind])).toEqual([
      ['Sepang Test', 'test'],
      ['Qatar Airways Grand Prix of Qatar', undefined],
      ['Repsol Grand Prix of Portugal', undefined],
      ['Valencia Test', 'test'],
    ]);
    // Los test son solo de MotoGP: Moto2 y Moto3 tienen los suyos.
    expect(m2.events.map((e) => e.kind)).toEqual([undefined, undefined]);
    const qat = gp.events[1]!;
    expect(qat).toMatchObject({
      round: 20,
      circuit: 'Lusail International Circuit',
      country: 'Catar',
      tz: 'Asia/Qatar',
      dateStart: '2026-11-06',
      dateEnd: '2026-11-08',
      sessionsStatus: 'published',
    });
    expect(qat.source.url).toBe(
      'https://www.motogp.com/en/calendar/2026/event/qatar/3f3d3f5e-851c-42d2-887a-8ce8b41fa908',
    );
    expect(qat.source).toMatchObject({ kind: 'api', method: 'directo', fetchedAt: '2026-11-10T12:00:00Z' });

    const byEvent = (chunk: typeof gp, id: string) => chunk.sessions.filter((s) => s.eventId === id);
    // MotoGP: FP1, PR, FP2, Q1, Q2, SPR, WUP, RAC. Moto2/Moto3: FP1, PR, FP2, Q1, Q2, RAC.
    expect(byEvent(gp, qat.id).map((s) => s.name)).toEqual([
      'Práctica libre 1',
      'Práctica',
      'Práctica libre 2',
      'Clasificación Q1',
      'Clasificación Q2',
      'Sprint',
      'Warm Up',
      'Carrera',
    ]);
    expect(byEvent(m2, m2.events[0]!.id)).toHaveLength(6);
    expect(byEvent(m3, m3.events[0]!.id)).toHaveLength(6);

    for (const e of [...gp.events, ...m2.events]) eventSchema.parse(e);
    for (const s of [...gp.sessions, ...m2.sessions, ...m3.sessions]) sessionSchema.parse(s);
    expect(validateSessions(gp.sessions, gp.events).issues).toEqual([]);
  });

  it('convierte a UTC y usa el fin publicado salvo en carreras', async () => {
    const { ctx } = setup();
    const gp = await motogpAdapter.schedule(series('motogp', 'MotoGP'), ctx);
    const m3 = await motogpAdapter.schedule(series('moto3', 'Moto3'), ctx);
    const qatId = gp.events[1]!.id;
    const fp1 = gp.sessions.find((s) => s.eventId === qatId && s.name === 'Práctica libre 1')!;
    expect(fp1).toMatchObject({
      type: 'practica',
      startUtc: '2026-11-06T11:45:00Z',
      endUtc: '2026-11-06T12:30:00Z',
      endEstimated: false,
      localStartText: '14:45',
      broadcast: ['ESPN'],
      broadcastIsDefault: true,
    });
    const race = gp.sessions.find((s) => s.eventId === qatId && s.type === 'carrera')!;
    expect(race).toMatchObject({ startUtc: '2026-11-08T16:00:00Z', endUtc: '2026-11-08T16:50:00Z', endEstimated: true });
    // Portugal (UTC+0 en noviembre), Moto3 FP1 09:00 local.
    const porM3 = m3.sessions.find((s) => s.eventId === m3.events[1]!.id && s.name === 'Práctica libre 1')!;
    expect(porM3.startUtc).toBe('2026-11-20T09:00:00Z');
    expect(porM3.localStartText).toBe('09:00');
  });
});

describe('MotoGP: test entre semana', () => {
  const motogp = series('motogp', 'MotoGP');

  it('el test de Valencia (martes) sale del calendario 2027 sin esperar a que termine la temporada', async () => {
    const { ctx, http } = setup();
    const chunk = await motogpAdapter.schedule(motogp, ctx);
    const test = chunk.events.find((e) => e.name === 'Valencia Test')!;
    // Sin número de fecha: `sequence` es 1 también para el primer test y lo confundiría con el primer Gran Premio.
    expect(test).toMatchObject({
      id: stableHash('motogp', 2027, VALENCIA_TEST),
      kind: 'test',
      circuit: 'Circuit Ricardo Tormo',
      country: 'España',
      tz: 'Europe/Madrid',
      dateStart: '2026-12-01',
      dateEnd: '2026-12-01',
      sessionsStatus: 'published',
    });
    expect(test.round).toBeUndefined();
    expect(test.source.url).toBe(`https://www.motogp.com/en/calendar/2027/event/valencia-test/${VALENCIA_TEST}`);
    const sessions = chunk.sessions.filter((s) => s.eventId === test.id);
    expect(sessions.map((s) => [s.type, s.name, s.originalName, s.startUtc, s.endUtc, s.endEstimated])).toEqual([
      ['practica', 'Test · Sesión 1', 'Session 1', '2026-12-01T09:00:00Z', '2026-12-01T12:00:00Z', false],
      ['practica', 'Test · Sesión 2', 'Session 2', '2026-12-01T12:20:00Z', '2026-12-01T16:00:00Z', false],
    ]);
    // Del calendario siguiente solo entran los test de este año: ni el shakedown de enero ni los grandes premios.
    expect(chunk.events.some((e) => e.dateStart >= '2027')).toBe(false);
    expect(validateSessions(chunk.sessions, chunk.events).issues).toEqual([]);
    expect(http.calls.filter((u) => u.includes('seasonYear'))).toEqual([2026, 2027].map((y) => `${MOTOGP_API}/events?seasonYear=${y}`));
  });

  it('con la temporada terminada queda publicado después de correrse, sin repetirse, y no cambia de id el 1 de enero', async () => {
    const id = stableHash('motogp', 2027, VALENCIA_TEST);
    for (const now of ['2026-11-30T12:00:00Z', '2026-12-01T10:00:00Z', '2026-12-20T12:00:00Z']) {
      const out = await scheduleWithNextSeason(motogpAdapter, motogp, setup(now).ctx);
      expect(out.events.filter((e) => e.id === id)).toHaveLength(1);
      expect(out.events.filter((e) => e.dateStart >= '2027').map((e) => e.name)).toEqual(['Shakedown Test', 'Grand Prix of Thailand']);
    }
    const jan = await motogpAdapter.schedule(motogp, setup('2027-01-05T12:00:00Z').ctx);
    expect(jan.events[0]).toMatchObject({ id, name: 'Valencia Test' });
  });

  it('si el calendario siguiente no se puede leer, la temporada en curso sale igual', async () => {
    const { [`${MOTOGP_API}/events?seasonYear=2027`]: _, ...only2026 } = routes;
    const chunk = await motogpAdapter.schedule(motogp, setup(undefined, only2026).ctx);
    expect(chunk.events.map((e) => e.name)).toEqual(['Sepang Test', 'Qatar Airways Grand Prix of Qatar', 'Repsol Grand Prix of Portugal']);
  });

  it('nombra las tandas por día y sesión, no con el código (que numera todo el test)', async () => {
    expect(testSessionName('Session 1', 'FP1')).toBe('Session 1');
    expect(testSessionName('Day 2 Session 1', 'FP3')).toBe('Day 2 - Session 1');
    expect(testSessionName('  ', 'FP3')).toBe('FP3');
    const chunk = await motogpAdapter.schedule(motogp, setup().ctx);
    const sepang = chunk.events.find((e) => e.name === 'Sepang Test')!;
    expect(chunk.sessions.filter((s) => s.eventId === sepang.id).map((s) => s.name)).toEqual([
      'Test · Día 1 - Sesión 1',
      'Test · Día 1 - Sesión 2',
      'Test · Día 2 - Sesión 1',
      'Test · Día 2 - Sesión 2',
      'Test · Día 3 - Sesión 1',
      'Test · Día 3 - Sesión 2',
    ]);
  });

  it('lee los tiempos del test con test=true (mejor vuelta en fastest_lap) y el clima medido', async () => {
    const { ctx, http } = setup();
    const chunk = await motogpAdapter.schedule(motogp, ctx);
    const sepang = chunk.events.find((e) => e.name === 'Sepang Test')!;
    const first = chunk.sessions.find((s) => s.eventId === sepang.id)!;
    const res = await motogpAdapter.results!(motogp, ctx, {
      events: chunk.events,
      sessions: chunk.sessions,
      pendingSessions: [first],
      standingsStale: false,
    });
    const file = eventResultsFileSchema.parse(res.results[0]);
    expect(file.eventId).toBe(sepang.id);
    expect(file.sessions).toHaveLength(1);
    expect(file.sessions[0]).toMatchObject({
      sessionId: first.id,
      source: { url: 'https://www.motogp.com/en/gp-results/2026/my2/motogp/fp1/classification' },
    });
    expect(file.sessions[0]!.conditions?.airC).toBeGreaterThan(20);
    expect(file.sessions[0]!.rows).toEqual([
      { pos: 1, driver: 'Alex Marquez', number: '73', team: 'BK8 Gresini Racing MotoGP', vehicle: 'Ducati', laps: 31, time: '1:57.487', bestLap: '1:57.487' },
      { pos: 2, driver: 'Luca Marini', number: '10', team: 'Honda HRC Castrol', vehicle: 'Honda', laps: 30, gap: '+0.358', bestLap: '1:57.845' },
      { pos: 22, driver: 'Andrea Dovizioso', number: '4', team: 'Yamaha Factory Racing', vehicle: 'Yamaha', laps: 35, gap: '+3.194', bestLap: '2:00.681' },
    ]);
    // Solo se consulta la temporada de la sesión pedida.
    expect(http.calls.filter((u) => u.includes('/results/events'))).toEqual([`${R}/events?seasonUuid=${SEASON}&isFinished=true`]);
    expect(mapClassification([{ position: null, rider: { full_name: 'X Y' }, fastest_lap: '' }], 'FP1')).toEqual([{ pos: null, driver: 'X Y', status: 'Sin tiempo' }]);
  });

  it('si los resultados de la temporada siguiente no responden, ese test espera y lo demás se lee igual', async () => {
    const { ctx } = setup('2026-12-02T12:00:00Z');
    const chunk = await motogpAdapter.schedule(motogp, ctx);
    const valencia = chunk.events.find((e) => e.name === 'Valencia Test')!;
    const sepang = chunk.events.find((e) => e.name === 'Sepang Test')!;
    const pendingSessions = [
      chunk.sessions.find((s) => s.eventId === valencia.id)!,
      chunk.sessions.find((s) => s.eventId === sepang.id)!,
    ];
    // Los eventos terminados de 2027 no están en los fixtures (404).
    const res = await motogpAdapter.results!(motogp, ctx, { events: chunk.events, sessions: chunk.sessions, pendingSessions, standingsStale: false });
    expect(res.deferred).toEqual([pendingSessions[0]!.id]);
    expect(res.results.map((f) => f.eventId)).toEqual([sepang.id]);
  });
});

describe('MotoGP: resultados y campeonato', () => {
  it('mapea la clasificación de carrera y práctica y el campeonato', async () => {
    const { ctx } = setup();
    const s = series('motogp', 'MotoGP');
    const chunk = await motogpAdapter.schedule(s, ctx);
    const pending = pendingResultSessions(chunk.sessions, ctx.now, {});
    // Terminaron Qatar (8) y el test de Sepang (6); Portugal y el test de Valencia son a futuro.
    expect(pending).toHaveLength(14);

    const res = await motogpAdapter.results!(s, ctx, {
      events: chunk.events,
      sessions: chunk.sessions,
      pendingSessions: pending,
      standingsStale: true,
    });
    expect(res.results).toHaveLength(2);
    const qatId = chunk.events[1]!.id;
    const file = eventResultsFileSchema.parse(res.results.find((f) => f.eventId === qatId));
    // Hay fixture solo para FP1 y carrera; el resto queda pendiente.
    expect(file.sessions).toHaveLength(2);

    const raceId = chunk.sessions.find((x) => x.eventId === file.eventId && x.type === 'carrera')!.id;
    const race = file.sessions.find((x) => x.sessionId === raceId)!;
    expect(race.source.url).toBe('https://www.motogp.com/en/gp-results/2026/qat/motogp/rac/classification');
    expect(race.rows[0]).toEqual({
      pos: 1,
      driver: 'Marco Bezzecchi',
      number: '72',
      team: 'Aprilia Racing',
      vehicle: 'Aprilia',
      laps: 22,
      time: '41:29.173',
      points: 25,
    });
    expect(race.rows[1]).toMatchObject({ pos: 2, driver: 'Marc Marquez', gap: '+3.083', points: 20 });
    expect(race.rows[2]).toMatchObject({ pos: null, status: 'DNF', driver: 'Diogo Moreira' });

    const fp1Id = chunk.sessions.find((x) => x.eventId === file.eventId && x.name === 'Práctica libre 1')!.id;
    const fp1 = file.sessions.find((x) => x.sessionId === fp1Id)!;
    expect(fp1.rows[0]).toMatchObject({ pos: 1, driver: 'Marc Marquez', bestLap: '1:52.278', time: '1:52.278' });
    expect(fp1.rows[1]).toMatchObject({ pos: 2, gap: '+0.110' });

    const st = standingsFileSchema.parse(res.standings);
    expect(st.source.url).toBe('https://www.motogp.com/en/world-standing/2026/motogp/championship-standings');
    expect(st.tables.map((t) => t.title)).toEqual(['Pilotos', 'Equipos', 'Constructores']);
    expect(st.tables[0]!.rows[0]).toEqual({
      pos: 1,
      name: 'Marc Marquez',
      team: 'Ducati Lenovo Team',
      number: '93',
      points: 431,
      wins: 7,
    });
    expect(st.tables[1]!.rows[0]).toEqual({ pos: 1, name: 'Aprilia Racing', points: 728 });
    expect(st.tables[2]!.rows[0]).toEqual({ pos: 1, name: 'Ducati', points: 569 });
  });

  it('no consulta resultados si no hay nada pendiente', async () => {
    const { ctx, http } = setup();
    const s = series('moto2', 'Moto2');
    const chunk = await motogpAdapter.schedule(s, ctx);
    const res = await motogpAdapter.results!(s, ctx, {
      events: chunk.events,
      sessions: chunk.sessions,
      pendingSessions: [],
      standingsStale: false,
    });
    expect(res).toEqual({ results: [] });
    expect(http.calls.some((u) => u.includes('/results/'))).toBe(false);
  });
});

describe('MotoGP: clasificación desde el PDF oficial', () => {
  // Warm Up de MotoGP en Indonesia 2026: la API lo da por terminado con la tabla vacía; el PDF la tiene.
  const text = readFileSync(new URL('./fixtures/motogp/wup-ina-classification.txt', import.meta.url), 'utf8');

  it('separa velocidad y puesto, y vueltas y equipo, que el texto del PDF pega', () => {
    const read = pdfClassification(text, new Map([['49', { name: 'Fabio Di Giannantonio', maker: 'Ducati' }]]));
    const rows = mapClassification(read.rows, 'WUP');
    expect(rows).toHaveLength(21);
    expect(rows[0]).toEqual({ pos: 1, driver: 'Marco Bezzecchi', number: '72', team: 'Aprilia Racing', vehicle: 'Aprilia', laps: 7, bestLap: '1:29.617', time: '1:29.617' });
    expect(rows[1]).toMatchObject({ pos: 2, driver: 'Raul Fernandez', number: '25', team: 'SuperFile Trackhouse MotoGP Team', laps: 6, gap: '+0.043' });
    expect(rows[5]).toMatchObject({ pos: 6, driver: 'Fabio Di Giannantonio', team: 'Pertamina Enduro VR46 Racing Team' });
    expect(rows[9]).toMatchObject({ pos: 10, number: '79', driver: 'Ai Ogura' });
    expect(rows[16]).toMatchObject({ pos: 17, driver: 'Maverick Viñales', vehicle: 'KTM' });
    expect(rows[20]).toMatchObject({ pos: 21, driver: 'Johann Zarco', gap: '+2.256' });
  });

  it('lee las condiciones del pie del PDF', () => {
    expect(mapConditions(pdfClassification(text).condition)).toEqual({ airC: 29, trackC: 55, humidity: 68, track: 'Seca' });
  });
});

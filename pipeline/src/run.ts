/**
 * Corrida completa del pipeline:
 *   1. Carga las series (default + usuario + descubiertas).
 *   2. Lee el calendario y los cronogramas de cada serie habilitada (lector directo o flujo genérico).
 *   3. Valida, fusiona con la corrida anterior y detecta cambios de horario.
 *   4. Busca resultados de sesiones terminadas y actualiza campeonatos.
 *   5. Lee las listas oficiales de inscriptos vencidas (data/rosters/**, sin IA; si fallan se conservan).
 *   6. Escribe data/schedule.json, data/status.json, data/results/**, data/standings/**, data/stages/**,
 *      data/drivers.json, data/drivers-index.json, data/drivers/*.json, data/teams.json y data/feeds/*.ics.
 *   7. Completa las fichas de circuitos nuevos o vencidos en data/circuits.json (si falla, no afecta al resto).
 *   8. Lee los feeds de noticias y escribe data/news.json (si falla, no afecta al resto).
 *   9. Completa de a poco el historial: pilotos en data/bios/drivers/*.json (Wikidata, Wikipedia, Commons y fotos
 *      oficiales) y equipos y categorías en data/bios/teams.json y data/bios/series.json. Si falla, no afecta al resto.
 *
 * Uso: npm run pipeline -- [--only=f1,motogp] [--skip-results] [--skip-rosters] [--skip-circuits] [--skip-tracks] [--skip-news]
 *      [--skip-bios] [--dry-run]
 */
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  driversFileSchema,
  eventStagesFileSchema,
  scheduleFileSchema,
  statusFileSchema,
  teamsFileSchema,
  type EventStagesFile,
  type RosterFile,
  type ScheduleFile,
  type Series,
  type SeriesStatus,
  type StatusFile,
} from '@dm/shared';
import { adapters } from './adapters/index.ts';
import { genericAdapter, withSeriesSeason } from './generic/index.ts';
import { loadConfig } from './core/config.ts';
import { createContext } from './core/context.ts';
import { normalizeEvent, normalizeSession } from './core/builders.ts';
import { buildFeed, writeSeriesFeeds } from './core/feed.ts';
import { duplicateCandidates, ignoredPairs } from './core/driver-candidates.ts';
import { buildIndexFromData } from './core/drivers.ts';
import { writeDriverFiles } from './core/driver-files.ts';
import { createLogger } from './core/log.ts';
import { mergeRun, type SeriesOutcome } from './core/merge.ts';
import { CACHE_DIR, DATA_DIR } from './core/paths.ts';
import { collectExistingResults, runResultsForSeries, type AttemptsLog } from './core/results.ts';
import { runRosters } from './core/rosters.ts';
import { hasSeasonToken, scheduleWithNextSeason, seriesForSeason } from './core/season.ts';
import { readJson, writeJson, writeText } from './core/store.ts';
import { runCircuits } from './circuits/index.ts';
import { createOverpassHttp, runTracks } from './circuits/tracks-run.ts';
import { runNews } from './news/index.ts';
import { runTeamBios } from './bios/teams-run.ts';
import { BIOS_PER_RUN, runDriverBios } from './bios/index.ts';
import type { Adapter, AdapterContext } from './core/types.ts';
import { coverSessionDays, validateSessions } from './validate.ts';

export interface RunOptions {
  only?: string[];
  skipResults?: boolean;
  skipNews?: boolean;
  skipRosters?: boolean;
  skipCircuits?: boolean;
  skipTracks?: boolean;
  /** No completar el historial de pilotos, equipos y categorías (data/bios). */
  skipBios?: boolean;
  dryRun?: boolean;
  now?: Date;
  dataDir?: string;
  configDir?: string;
  concurrency?: number;
}

/** Trazados nuevos por corrida (cada consulta a Overpass tarda ~40 s). */
const TRACKS_PER_RUN = 4;

export function resolveAdapter(series: Series): Adapter {
  if (series.strategy === 'adapter') {
    const a = series.adapter ? adapters[series.adapter] : undefined;
    if (!a) throw new Error(`La serie ${series.id} indica el lector "${series.adapter}", que no existe`);
    return a;
  }
  return genericAdapter;
}

export async function run(opts: RunOptions = {}): Promise<{ schedule: ScheduleFile; status: StatusFile }> {
  const log = createLogger('pipeline');
  const dataDir = opts.dataDir ?? DATA_DIR;
  const cacheDir = opts.dataDir ? path.join(opts.dataDir, '_cache') : CACHE_DIR;
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString().replace(/\.\d{3}Z$/, 'Z');

  const config = await loadConfig(opts.configDir, dataDir);
  const previous = await readJson(path.join(dataDir, 'schedule.json'), scheduleFileSchema);
  const previousStatus = await readJson(path.join(dataDir, 'status.json'), statusFileSchema);
  const prevStatusMap = new Map((previousStatus?.series ?? []).map((s) => [s.seriesId, s]));

  const ctx = createContext({
    now,
    durations: config.durations,
    broadcast: config.broadcast,
    previous,
    log,
    cacheDir,
  });

  const selected = config.series.filter((s) => !opts.only || opts.only.includes(s.id));
  const outcomes = new Map<string, SeriesOutcome>();
  // Lo publicado (schedule.series, sourceUrl de los estados) lleva las URL de la temporada vigente de cada serie;
  // los lectores reciben la serie con los marcadores {season} y los resuelven según la temporada que leen.
  const published = await Promise.all(
    config.series.map(async (s) =>
      [...s.officialUrls, ...(s.rosterUrls ?? [])].some(hasSeasonToken)
        ? seriesForSeason(s, (await withSeriesSeason(s, { ...ctx, log: log.child(s.id) })).season)
        : s,
    ),
  );
  const publishedById = new Map(published.map((s) => [s.id, s]));

  // Con --only, las series no seleccionadas conservan sus datos anteriores tal cual.
  const untouched = opts.only ? config.series.filter((s) => !opts.only!.includes(s.id)) : [];

  await pool(selected, opts.concurrency ?? 4, async (series) => {
    if (!series.enabled) {
      outcomes.set(series.id, { kind: 'disabled' });
      return;
    }
    const slog = log.child(series.id);
    try {
      const adapter = resolveAdapter(series);
      // Si la temporada ya terminó, también la siguiente (si el sitio oficial ya la publica).
      const chunk = await scheduleWithNextSeason(adapter, series, { ...ctx, log: slog });
      const { valid, issues } = validateSessions(chunk.sessions, chunk.events);
      for (const i of issues) slog.warn(`Sesión descartada ${i.sessionId}: ${i.reason}`);
      outcomes.set(series.id, { kind: 'ok', chunk: { ...chunk, sessions: valid } });
      slog.info(`${chunk.events.length} eventos, ${valid.length} sesiones`);
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      slog.error(error.message);
      outcomes.set(series.id, { kind: 'error', error });
    }
  });

  const merged = mergeRun(selected.map((s) => publishedById.get(s.id) ?? s), outcomes, previous, prevStatusMap, nowIso, ctx.horizonDays);
  for (const s of untouched) {
    merged.events.push(...(previous?.events ?? []).filter((e) => e.seriesId === s.id));
    merged.sessions.push(...(previous?.sessions ?? []).filter((x) => x.seriesId === s.id));
    const st = prevStatusMap.get(s.id);
    if (st) merged.statuses.push(st);
  }
  // Lo que se conserva de corridas anteriores (series con error, cronogramas fuera del horizonte, --only) no pasó
  // por los constructores de esta corrida: se le aplican los mismos nombres prolijos (no cambia ningún id).
  const groupOf = new Map(config.series.map((s) => [s.id, s]));
  merged.events = merged.events.map((e) => normalizeEvent(e, groupOf.get(e.seriesId)));
  const mergedById = new Map(merged.events.map((e) => [e.id, e]));
  merged.sessions = merged.sessions.map((s) => normalizeSession(s, mergedById.get(s.eventId)));

  // Resultados y campeonatos
  const attemptsFile = path.join(cacheDir, 'results-attempts.json');
  const attempts = (await readJson<AttemptsLog>(attemptsFile)) ?? {};
  const withResults = await collectExistingResults(dataDir, merged.events);
  if (!opts.skipResults) {
    await pool(selected, opts.concurrency ?? 4, async (series) => {
      if (outcomes.get(series.id)?.kind !== 'ok') return;
      const slog = log.child(`${series.id}:resultados`);
      try {
        const out = await runResultsForSeries(
          series,
          resolveAdapter(series),
          { ...ctx, log: slog } as AdapterContext,
          merged.events.filter((e) => e.seriesId === series.id),
          merged.sessions
            .filter((s) => s.seriesId === series.id)
            .map((s) => ({ ...s, hasResults: s.hasResults || withResults.has(s.id) })),
          attempts,
          dataDir,
          !!opts.dryRun,
        );
        out.withResults.forEach((id) => withResults.add(id));
        const st = merged.statuses.find((x) => x.seriesId === series.id);
        if (st) st.standingsAvailable = out.standingsAvailable;
      } catch (err) {
        slog.error(`Resultados: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
  }
  for (const s of merged.sessions) if (withResults.has(s.id)) s.hasResults = true;
  // Recién acá (los lectores de resultados buscan cada evento por las fechas del calendario oficial).
  merged.events = coverSessionDays(merged.events, merged.sessions);

  const schedule: ScheduleFile = {
    version: 1,
    generatedAt: nowIso,
    series: published,
    events: merged.events,
    sessions: merged.sessions.sort((a, b) => a.startUtc.localeCompare(b.startUtc)),
  };
  const status: StatusFile = {
    version: 1,
    generatedAt: nowIso,
    series: sortStatuses(merged.statuses, published),
  };

  scheduleFileSchema.parse(schedule);
  statusFileSchema.parse(status);

  // Listas oficiales de inscriptos: independientes de Gemini y de que el calendario se haya podido leer.
  let freshRosters = new Map<string, RosterFile>();
  if (!opts.skipRosters) {
    freshRosters = await runRosters(
      selected,
      {
        now,
        season: ctx.season,
        http: ctx.http,
        log,
        seasonFor: async (s) => (await withSeriesSeason(s, { ...ctx, log: log.child(`${s.id}:inscriptos`) })).season,
      },
      dataDir,
      !!opts.dryRun,
      opts.concurrency ?? 4,
    );
  }

  // Índices de pilotos y equipos (tablas, inscriptos y resultados de carreras ya publicados).
  const { drivers, teams } = await buildIndexFromData(dataDir, published, schedule.events, schedule.sessions, nowIso, freshRosters);
  driversFileSchema.parse(drivers);
  teamsFileSchema.parse(teams);
  // Variantes del nombre que todavía no están en config/driver-aliases.json (no se unen solas: solo se avisa).
  const candidates = duplicateCandidates(drivers.drivers, ignoredPairs()).filter((c) => c.evidence.some((e) => e !== 'país'));
  if (candidates.length > 0) {
    log.info(`Pilotos: ${candidates.length} posibles duplicados por variantes del nombre (ver npm run drivers:candidates)`);
  }

  if (!opts.dryRun) {
    await writeJson(path.join(dataDir, 'schedule.json'), schedule);
    await writeJson(path.join(dataDir, 'status.json'), status);
    // drivers.json y teams.json completos, más el índice liviano y las fichas por grupo (solo las que cambiaron).
    const files = await writeDriverFiles(dataDir, drivers, teams);
    log.info(`Fichas de pilotos: ${files.written} grupos escritos, ${files.unchanged} sin cambios, ${files.removed} borrados`);
    await writeJson(attemptsFile, attempts);
    // Itinerarios de rally y rally raid (los de series con error se conservan: no se tocan).
    for (const [seriesId, outcome] of outcomes) {
      if (outcome.kind !== 'ok') continue;
      for (const file of outcome.chunk.stages ?? []) {
        eventStagesFileSchema.parse(file);
        const target = path.join(dataDir, 'stages', seriesId, `${file.eventId}.json`);
        // Sin cambios (salvo las fechas de lectura) no se reescribe: el commit de datos queda limpio.
        if (sameStages(await readJson<EventStagesFile>(target).catch(() => null), file)) continue;
        await writeJson(target, file);
      }
    }
    await writeText(
      path.join(dataDir, 'feeds', 'deporte-motor.ics'),
      buildFeed(published, schedule.events, schedule.sessions, now, { broadcast: config.broadcast }),
    );
    // Un calendario por categoría habilitada (data/feeds/{seriesId}.ics); borra los de las que ya no están.
    const feeds = await writeSeriesFeeds(path.join(dataDir, 'feeds'), published, schedule.events, schedule.sessions, now, { broadcast: config.broadcast });
    log.info(`Calendarios por categoría: ${feeds.written.length} escritos, ${feeds.unchanged.length} sin cambios, ${feeds.removed.length} borrados`);
  }

  // Fichas de circuitos: independiente del resto; ante cualquier error se conserva data/circuits.json.
  if (!opts.skipCircuits) {
    await runCircuits({
      events: schedule.events,
      series: published,
      log: log.child('circuitos'),
      now,
      dataDir,
      configDir: opts.configDir,
      dryRun: opts.dryRun,
    });
  }

  // Trazados (OpenStreetMap): pocos por corrida, porque cada consulta a Overpass tarda ~40 s. Los ya dibujados no se
  // vuelven a pedir. Ante cualquier error se sigue sin trazados nuevos.
  if (!opts.skipTracks) {
    try {
      const tracks = await runTracks({ http: createOverpassHttp(), log: log.child('trazados'), dataDir, now, limit: TRACKS_PER_RUN, dryRun: opts.dryRun });
      log.info(`Trazados: ${tracks.written.length} nuevos, ${tracks.without.length} sin trazado, ${tracks.failed.length} con error, ${tracks.pending} pendientes`);
    } catch (err) {
      log.warn(`Trazados: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Noticias: independiente del resto; ante cualquier error se conserva data/news.json.
  if (!opts.skipNews) {
    await runNews({
      http: ctx.http,
      log: log.child('noticias'),
      now,
      dataDir,
      configDir: opts.configDir,
      dryRun: opts.dryRun,
    });
  }

  // Historial de pilotos, equipos y categorías: pocos por corrida (Wikimedia limita las consultas) y solo lo nuevo o
  // vencido. Nunca hace fallar la corrida: ante un error se conservan las fichas anteriores.
  if (!opts.skipBios) {
    try {
      await runDriverBios({ log: log.child('historial'), dataDir, configDir: opts.configDir, now, limit: BIOS_PER_RUN, http: ctx.http, series: published, dryRun: opts.dryRun });
    } catch (err) {
      log.warn(`Historial de pilotos: ${err instanceof Error ? err.message : String(err)}`);
    }
    await runTeamBios({
      log: log.child('historial-equipos'),
      now,
      dataDir,
      configDir: opts.configDir,
      dryRun: opts.dryRun,
      seriesNames: new Map(published.map((s) => [s.id, s.name])),
    });
  }

  const counts = status.series.reduce<Record<string, number>>((acc, s) => {
    acc[s.state] = (acc[s.state] ?? 0) + 1;
    return acc;
  }, {});
  log.info(
    `Listo: ${schedule.events.length} eventos, ${schedule.sessions.length} sesiones, ${drivers.drivers.length} pilotos, ${teams.teams.length} equipos. Estados: ${JSON.stringify(counts)}`,
  );
  return { schedule, status };
}

/** true si dos itinerarios son iguales sin contar cuándo se leyeron (updatedAt y source.fetchedAt). */
export function sameStages(a: EventStagesFile | null, b: EventStagesFile): boolean {
  if (!a) return false;
  const strip = ({ updatedAt: _u, source: { fetchedAt: _f, ...source }, ...rest }: EventStagesFile) => JSON.stringify({ ...rest, source });
  return strip(a) === strip(b);
}

function sortStatuses(statuses: SeriesStatus[], series: Series[]): SeriesStatus[] {
  const order = new Map(series.map((s, i) => [s.id, i]));
  return [...statuses].sort((a, b) => (order.get(a.seriesId) ?? 999) - (order.get(b.seriesId) ?? 999));
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length) await fn(queue.shift()!);
  });
  await Promise.all(workers);
}

function parseArgs(argv: string[]): RunOptions {
  const opts: RunOptions = {};
  for (const arg of argv) {
    if (arg.startsWith('--only=')) opts.only = arg.slice(7).split(',').filter(Boolean);
    else if (arg === '--skip-results') opts.skipResults = true;
    else if (arg === '--skip-news') opts.skipNews = true;
    else if (arg === '--skip-rosters') opts.skipRosters = true;
    else if (arg === '--skip-circuits') opts.skipCircuits = true;
    else if (arg === '--skip-tracks') opts.skipTracks = true;
    else if (arg === '--skip-bios') opts.skipBios = true;
    else if (arg === '--dry-run') opts.dryRun = true;
  }
  return opts;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  // Algunos sitios (Overpass) tardan en aceptar la conexión y Node le da 250 ms a cada dirección: sin esto, en una
  // red sin salida IPv6 se cortan antes de probar la IPv4.
  setDefaultAutoSelectFamilyAttemptTimeout(2000);
  run(parseArgs(process.argv.slice(2))).catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

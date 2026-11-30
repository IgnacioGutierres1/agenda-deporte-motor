import { defineStore } from 'pinia';
import { markRaw } from 'vue';
import { DateTime } from 'luxon';
import {
  PERIOD_LABELS,
  resolvePeriod,
  type Period,
  type PeriodPreset,
  type ScheduleFile,
  type Series,
  type StatusFile,
} from '@dm/shared';
import { DataNotFoundError, fetchData } from '../lib/data.ts';
import {
  buildAuditRows,
  groupByDay,
  pendingEventsInPeriod,
  sessionsInPeriod,
  type AuditRow,
  type GridDay,
  type GridItem,
  type PendingItem,
} from '../lib/grid.ts';
import { useSettingsStore } from './settings.ts';
import { buildCircuits, type Circuit } from '../lib/circuits.ts';
import {
  WEEK,
  agendaPeriod,
  dayStrip,
  groupByEvent,
  nextSessionFrom,
  todayIn,
  type AgendaCard,
  type AgendaDay,
  type NextSession,
  type StripDay,
} from '../lib/agenda.ts';

function nowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export const PERIOD_PRESETS: PeriodPreset[] = [
  'esta-semana',
  'esta-y-la-proxima',
  'proximo-mes',
  'personalizado',
];

/** Lo que se guarda en el dispositivo. */
export const PERSISTED_SCHEDULE = ['preset', 'customFrom', 'customTo', 'excludedIds'];

/** Períodos de antes (por fin de semana) que pueden estar guardados, y el equivalente por semana. */
const OLD_PRESETS: Record<string, PeriodPreset> = {
  'este-finde': 'esta-semana',
  'proximos-2-findes': 'esta-y-la-proxima',
  'proximos-4-findes': 'proximo-mes',
};

/** Convierte el período guardado por una versión anterior; uno desconocido se descarta (queda el predeterminado). */
export function migrateSchedule(saved: Record<string, unknown>): Record<string, unknown> {
  const { preset, ...rest } = saved;
  const known = PERIOD_PRESETS.find((p) => p === (OLD_PRESETS[String(preset)] ?? preset));
  return known ? { ...rest, preset: known } : rest;
}

/** Datos publicados por el pipeline + período elegido + derivados para la grilla, exportación y auditoría. */
export const useScheduleStore = defineStore('schedule', {
  state: () => ({
    schedule: null as ScheduleFile | null,
    status: null as StatusFile | null,
    loading: false,
    /** Mensaje de error de la última carga (si no hay datos para mostrar). */
    error: null as string | null,
    /** true si todavía no hay datos publicados (404). */
    missing: false,
    /** Momento de la última descarga exitosa en este dispositivo. */
    fetchedAt: null as string | null,
    /** "Ahora" (ISO UTC); se actualiza con un temporizador para estados en vivo. */
    now: nowIso(),

    preset: 'esta-semana' as PeriodPreset,
    /** Fechas del período personalizado (YYYY-MM-DD, inclusivas). */
    customFrom: '',
    customTo: '',
    /** Sesiones que el usuario sacó de la exportación. */
    excludedIds: [] as string[],

    /** Día elegido en la franja de la Agenda (YYYY-MM-DD o "semana"); vacío = hoy. */
    agendaDay: '' as AgendaDay,
  }),

  getters: {
    generatedAt: (state): string | null => state.schedule?.generatedAt ?? null,

    seriesById: (state): Map<string, Series> => new Map((state.schedule?.series ?? []).map((s) => [s.id, s])),

    /** Circuitos con todos sus eventos (de categorías habilitadas). */
    circuits(state): Circuit[] {
      const enabled = new Set((state.schedule?.series ?? []).filter((s) => s.enabled).map((s) => s.id));
      return buildCircuits((state.schedule?.events ?? []).filter((e) => enabled.has(e.seriesId)));
    },

    periodLabel(state): string {
      return PERIOD_LABELS[state.preset];
    },

    /** Error del período personalizado (fechas incompletas o invertidas). */
    periodError(state): string | null {
      if (state.preset !== 'personalizado') return null;
      if (!state.customFrom || !state.customTo) return 'Elegí las fechas desde y hasta.';
      try {
        resolvePeriod('personalizado', state.now, this.periodOptions);
        return null;
      } catch (e) {
        return (e as Error).message;
      }
    },

    periodOptions(state) {
      const settings = useSettingsStore();
      return {
        zone: settings.timeZone,
        from: state.customFrom,
        to: state.customTo,
      };
    },

    period(state): Period {
      try {
        return resolvePeriod(state.preset, state.now, this.periodOptions);
      } catch {
        return resolvePeriod('esta-semana', state.now, this.periodOptions);
      }
    },

    /** Visible en la grilla: habilitada en el repo y no ocultada en este dispositivo. */
    visibleSeriesPredicate(): (s: Series) => boolean {
      const hidden = new Set(useSettingsStore().hiddenSeries);
      return (s: Series) => s.enabled && !hidden.has(s.id);
    },

    items(state): GridItem[] {
      return sessionsInPeriod(state.schedule, this.period, this.visibleSeriesPredicate, state.now);
    },

    days(): GridDay[] {
      return groupByDay(this.items, useSettingsStore().timeZone);
    },

    pendingEvents(state): PendingItem[] {
      return pendingEventsInPeriod(state.schedule, this.period, this.visibleSeriesPredicate);
    },

    /** Sesiones del período que se pueden exportar: las que todavía no terminaron (lo ya corrido no sirve en el calendario). */
    exportableItems(): GridItem[] {
      return this.items.filter((i) => !i.finished);
    },

    /** Sesiones que se exportan: las exportables, sin las que el usuario sacó. */
    exportItems(state): GridItem[] {
      const excluded = new Set(state.excludedIds);
      return this.exportableItems.filter((i) => !excluded.has(i.session.id));
    },

    auditRows(state): AuditRow[] {
      return buildAuditRows(state.schedule, state.status, this.period);
    },

    hasData: (state): boolean => state.schedule !== null,

    // ── Agenda (franja de días) ──
    today(state): string {
      return todayIn(state.now, useSettingsStore().timeZone);
    },
    selectedDay(state): AgendaDay {
      return state.agendaDay || this.today;
    },
    /** Franja de días: una semana atrás y un mes adelante, estirada hasta el día elegido si cae afuera (desde el calendario). */
    strip(state): StripDay[] {
      const zone = useSettingsStore().timeZone;
      let back = 7;
      let ahead = 30;
      if (state.agendaDay && state.agendaDay !== WEEK) {
        const diff = Math.round(DateTime.fromISO(state.agendaDay, { zone }).diff(DateTime.fromISO(this.today, { zone }), 'days').days);
        back = Math.max(back, -diff);
        ahead = Math.max(ahead, diff);
      }
      return dayStrip(state.now, zone, back, ahead);
    },
    agendaPeriod(state): Period {
      return agendaPeriod(this.selectedDay, state.now, useSettingsStore().timeZone);
    },
    agendaItems(state): GridItem[] {
      return sessionsInPeriod(state.schedule, this.agendaPeriod, this.visibleSeriesPredicate, state.now);
    },
    agendaCards(): AgendaCard[] {
      return groupByEvent(this.agendaItems);
    },
    agendaPending(state): PendingItem[] {
      return pendingEventsInPeriod(state.schedule, this.agendaPeriod, this.visibleSeriesPredicate);
    },
    /** Próxima sesión desde el día elegido (o desde ahora, si ese día ya empezó): para el estado vacío. */
    agendaNext(state): NextSession | null {
      const start = this.agendaPeriod.startUtc;
      return nextSessionFrom(state.schedule, start > state.now ? start : state.now, this.visibleSeriesPredicate);
    },
  },

  actions: {
    async load(opts: { force?: boolean } = {}) {
      this.loading = true;
      try {
        const [schedule, status] = await Promise.all([
          fetchData<ScheduleFile>('schedule.json', opts),
          fetchData<StatusFile>('status.json', opts).catch(() => null),
        ]);
        // Sin proxies reactivos: el archivo se reemplaza entero en cada carga y nunca se modifica en el lugar.
        // Con miles de sesiones, los proxies (y el $subscribe profundo de persistStore, que recorría todo
        // el archivo en cada cambio) eran la mayor parte del tiempo de bloqueo al abrir la app.
        this.schedule = markRaw(schedule);
        this.status = status ? markRaw(status) : null;
        this.error = null;
        this.missing = false;
        this.fetchedAt = nowIso();
        this.pruneExcluded();
      } catch (e) {
        if (e instanceof DataNotFoundError) {
          this.missing = true;
          this.error = null;
        } else {
          this.error = (e as Error).message;
        }
      } finally {
        this.loading = false;
        this.now = nowIso();
      }
    },

    setAgendaDay(day: AgendaDay) {
      this.agendaDay = day === this.today ? '' : day;
    },

    tick() {
      this.now = nowIso();
    },

    setPreset(preset: PeriodPreset) {
      if (preset === 'personalizado' && (!this.customFrom || !this.customTo)) {
        const zone = useSettingsStore().timeZone;
        const today = DateTime.fromISO(this.now, { zone: 'utc' }).setZone(zone);
        this.customFrom = today.toISODate()!;
        this.customTo = today.plus({ days: 7 }).toISODate()!;
      }
      this.preset = preset;
    },

    setExcluded(sessionId: string, excluded: boolean) {
      const set = new Set(this.excludedIds);
      if (excluded) set.add(sessionId);
      else set.delete(sessionId);
      this.excludedIds = [...set];
    },

    setAllExcluded(excluded: boolean) {
      this.excludedIds = excluded ? this.exportableItems.map((i) => i.session.id) : [];
    },

    /** Olvida exclusiones de sesiones que ya no existen. */
    pruneExcluded() {
      const ids = new Set((this.schedule?.sessions ?? []).map((s) => s.id));
      this.excludedIds = this.excludedIds.filter((id) => ids.has(id));
    },
  },
});

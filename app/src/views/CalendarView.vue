<template>
  <div class="page calendar-view">
    <DataState />

    <template v-if="hasData">
      <div class="cal-head">
        <button type="button" class="icon-btn" aria-label="Mes anterior" data-test="cal-prev" @click="go(-1)">
          <AppIcon name="back" />
        </button>
        <h2 class="cal-title grow" aria-live="polite" data-test="cal-title">{{ title }}</h2>
        <button type="button" class="icon-btn" aria-label="Mes siguiente" data-test="cal-next" @click="go(1)">
          <AppIcon name="chevron" />
        </button>
      </div>

      <div v-if="!showingToday || followedIds.length" class="cal-tools">
        <button v-if="!showingToday" type="button" class="pill" data-test="cal-today" @click="pick(today)">Hoy</button>
        <button
          v-if="followedIds.length"
          type="button"
          class="pill"
          :class="{ active: onlyFollowed }"
          :aria-pressed="onlyFollowed"
          data-test="cal-only-followed"
          @click="setAgendaOnlyFollowed(!onlyFollowed)"
        >
          <AppIcon name="star" :size="15" :filled="onlyFollowed" /> Las que sigo
        </button>
      </div>

      <div class="cal-grid card" role="grid" :aria-label="title">
        <div class="cal-row cal-weekdays" role="row">
          <span v-for="(d, i) in weekdays" :key="i" class="cal-weekday small dim" role="columnheader">{{ d }}</span>
        </div>
        <div v-for="(week, w) in weeks" :key="w" class="cal-row" role="row">
          <button
            v-for="d in week"
            :key="d.date"
            type="button"
            role="gridcell"
            class="cal-day"
            :class="{ out: !d.inMonth, today: d.date === today, selected: d.date === selectedDate, busy: count(d.date) > 0 }"
            :aria-pressed="d.date === selectedDate"
            :aria-label="dayAria(d.date)"
            :data-date="d.date"
            @click="pick(d.date)"
          >
            <span class="cal-num">{{ d.day }}</span>
            <span class="cal-dots" aria-hidden="true">
              <span v-for="s in dots(d.date)" :key="s.id" class="cal-dot" :style="{ background: color(s) }" />
              <span v-if="extra(d.date)" class="cal-more">+{{ extra(d.date) }}</span>
            </span>
          </button>
        </div>
      </div>

      <section class="card flush cal-day-panel" data-test="cal-day">
        <h2 class="card-title cal-day-title">
          {{ selectedLabel }}
          <span v-if="selectedRelative" class="small dim">· {{ selectedRelative }}</span>
        </h2>
        <ul v-if="selectedEntries.length" class="list-card inset">
          <li v-for="e in selectedEntries" :key="e.event.id">
            <RouterLink :to="`/evento/${e.event.id}`" class="list-row cal-entry">
              <SeriesCrest :series="e.series" :size="30" />
              <span class="grow">
                <span class="block">
                  <strong>{{ e.series.shortName || e.series.name }}</strong> · {{ e.event.name }}
                  <span v-if="isLive(e)" class="badge badge-live">En vivo</span>
                </span>
                <span class="block small" :class="e.sessions.length ? 'dim' : 'warn-text'">{{ sessionsText(e) }}</span>
              </span>
              <AppIcon name="chevron" :size="16" class="dim" />
            </RouterLink>
          </li>
        </ul>
        <p v-else class="card-foot dim">
          No hay carreras este día.
          <button v-if="nextDate" type="button" class="link-btn" data-test="cal-next-date" @click="pick(nextDate)">
            Próxima: {{ nextDateLabel }}
          </button>
        </p>
        <div v-if="selectedEntries.length" class="cal-day-foot">
          <button type="button" class="btn btn-block" data-test="cal-open-day" @click="openDay">
            Ver los horarios de este día
          </button>
        </div>
      </section>
    </template>
  </div>
</template>

<script lang="ts">
import { defineComponent } from 'vue';
import { mapActions, mapState } from 'pinia';
import { DateTime } from 'luxon';
import { formatDayLabel, type Series } from '@dm/shared';
import AppIcon from '../components/AppIcon.vue';
import DataState from '../components/DataState.vue';
import SeriesCrest from '../components/SeriesCrest.vue';
import { useScheduleStore } from '../stores/schedule.ts';
import { useSettingsStore } from '../stores/settings.ts';
import { seriesColor } from '../lib/grid.ts';
import { relativeDay } from '../lib/agenda.ts';
import { noTimesNote } from '../lib/stages.ts';
import { fixMonthAbbr } from '../lib/format.ts';
import {
  WEEKDAY_INITIALS,
  calendarEntries,
  daySeries,
  monthOf,
  monthTitle,
  monthWeeks,
  shiftMonth,
  type CalendarEntry,
  type MonthDay,
} from '../lib/monthCalendar.ts';

/** Puntitos de color por día (una categoría cada uno); el resto va como "+N". */
const MAX_DOTS = 3;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Calendario del mes: qué días hay carreras (un puntito por categoría) y, al tocar un día, sus eventos con los
 * horarios. El día elegido va en la dirección (?dia=) para que "Volver" desde un evento lo conserve.
 */
export default defineComponent({
  name: 'CalendarView',
  components: { AppIcon, DataState, SeriesCrest },
  data() {
    return {
      /** Mes que se está mirando (YYYY-MM): se puede mover sin cambiar el día elegido. */
      month: '',
    };
  },
  computed: {
    ...mapState(useScheduleStore, ['hasData', 'schedule', 'today', 'now', 'visibleSeriesPredicate']),
    ...mapState(useSettingsStore, { followedIds: 'followedSeriesIds', timeZone: 'timeZone', onlyFollowedSetting: 'agendaOnlyFollowed' }),
    selectedDate(): string {
      const q = this.$route.query.dia;
      return typeof q === 'string' && DATE_RE.test(q) ? q : this.today;
    },
    viewMonth(): string {
      return this.month || monthOf(this.selectedDate);
    },
    title(): string {
      return monthTitle(this.viewMonth);
    },
    weekdays(): string[] {
      return WEEKDAY_INITIALS;
    },
    weeks(): MonthDay[][] {
      return monthWeeks(this.viewMonth);
    },
    onlyFollowed(): boolean {
      return this.onlyFollowedSetting && this.followedIds.length > 0;
    },
    predicate(): (s: Series) => boolean {
      const visible = this.visibleSeriesPredicate;
      if (!this.onlyFollowed) return visible;
      const followed = new Set(this.followedIds);
      return (s: Series) => visible(s) && followed.has(s.id);
    },
    /** Eventos de cada día visible en la grilla, y hasta 60 días más (para "Próxima" en un día vacío). */
    entries(): Map<string, CalendarEntry[]> {
      const first = this.weeks[0]![0]!.date;
      const lastWeek = this.weeks[this.weeks.length - 1]!;
      const last = DateTime.fromISO(lastWeek[6]!.date).plus({ days: 60 }).toISODate()!;
      return calendarEntries(this.schedule, first, last, this.timeZone, this.predicate);
    },
    selectedEntries(): CalendarEntry[] {
      return this.entries.get(this.selectedDate) ?? [];
    },
    selectedLabel(): string {
      const s = formatDayLabel(this.selectedDate, this.timeZone);
      return s.charAt(0).toUpperCase() + s.slice(1);
    },
    /** "hoy", "mañana", "ayer" (lo demás ya lo dice la fecha). */
    selectedRelative(): string {
      const rel = relativeDay(this.selectedDate, this.today, this.timeZone);
      return ['hoy', 'mañana', 'ayer'].includes(rel) ? rel : '';
    },
    showingToday(): boolean {
      return this.selectedDate === this.today && this.viewMonth === monthOf(this.today);
    },
    /** Próximo día con carreras después del elegido (dentro de lo calculado). */
    nextDate(): string {
      let best = '';
      for (const date of this.entries.keys()) {
        if (date > this.selectedDate && (!best || date < best)) best = date;
      }
      return best;
    },
    nextDateLabel(): string {
      if (!this.nextDate) return '';
      return fixMonthAbbr(DateTime.fromISO(this.nextDate).setLocale('es-AR').toFormat('cccc d LLL').replace('.', ''));
    },
  },
  watch: {
    /** Al elegir un día de otro mes (o volver con "Volver"), la grilla muestra su mes. */
    selectedDate: {
      immediate: true,
      handler(date: string) {
        this.month = monthOf(date);
      },
    },
  },
  methods: {
    ...mapActions(useScheduleStore, ['setAgendaDay']),
    ...mapActions(useSettingsStore, ['setAgendaOnlyFollowed']),
    go(delta: number) {
      this.month = shiftMonth(this.viewMonth, delta);
    },
    pick(date: string) {
      this.month = monthOf(date);
      if (date === this.selectedDate) return;
      void this.$router.replace({ query: { ...this.$route.query, dia: date === this.today ? undefined : date } });
    },
    count(date: string): number {
      return this.entries.get(date)?.length ?? 0;
    },
    dots(date: string): Series[] {
      return daySeries(this.entries.get(date)).slice(0, MAX_DOTS);
    },
    extra(date: string): number {
      return Math.max(0, daySeries(this.entries.get(date)).length - MAX_DOTS);
    },
    color(series: Series): string {
      return seriesColor(series);
    },
    dayAria(date: string): string {
      const n = this.count(date);
      const what = n === 0 ? 'sin carreras' : n === 1 ? '1 evento' : `${n} eventos`;
      return `${formatDayLabel(date, this.timeZone)}: ${what}`;
    },
    isLive(e: CalendarEntry): boolean {
      return e.sessions.some((s) => s.startUtc <= this.now && this.now < s.endUtc);
    },
    /** "10:30 Práctica 1 · 14:00 Práctica 2", o "Horarios a confirmar" si ese día no tiene horarios. */
    sessionsText(e: CalendarEntry): string {
      if (!e.sessions.length) {
        const note = noTimesNote(e.event);
        return note.charAt(0).toUpperCase() + note.slice(1);
      }
      return e.sessions
        .map((s) => `${DateTime.fromISO(s.startUtc, { zone: 'utc' }).setZone(this.timeZone).toFormat('HH:mm')} ${s.name}`)
        .join(' · ');
    },
    /** Lleva a la Agenda en ese día. */
    openDay() {
      this.setAgendaDay(this.selectedDate);
      void this.$router.push('/');
    },
  },
});
</script>

<style>
.cal-head {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  margin-bottom: 0.25rem;
}

.cal-title {
  margin: 0;
  text-align: center;
  font-size: 1.1rem;
  font-weight: 800;
}

.cal-tools {
  display: flex;
  justify-content: center;
  flex-wrap: wrap;
  gap: 0.4rem;
  min-height: 34px;
  margin-bottom: 0.6rem;
}

.cal-grid {
  padding: 0.4rem;
  margin-bottom: 0.75rem;
}

.cal-row {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 2px;
}

.cal-weekday {
  padding: 0.2rem 0 0.35rem;
  text-align: center;
  font-weight: 700;
}

.cal-day {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
  gap: 0.2rem;
  min-height: 50px;
  padding: 0.35rem 0 0.25rem;
  border: none;
  border-radius: 10px;
  background: transparent;
  color: var(--text);
  font: inherit;
}

.cal-day.out {
  opacity: 0.4;
}

.cal-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.8rem;
  height: 1.8rem;
  border-radius: 50%;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.cal-day.busy .cal-num {
  font-weight: 800;
}

.cal-day.today .cal-num {
  box-shadow: inset 0 0 0 2px var(--accent);
  color: var(--accent);
}

.cal-day.selected {
  background: color-mix(in srgb, var(--accent) 14%, transparent);
}

.cal-day.selected .cal-num {
  background: var(--accent);
  color: var(--accent-text);
  box-shadow: none;
}

.cal-dots {
  display: flex;
  align-items: center;
  gap: 2px;
  min-height: 8px;
}

.cal-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.cal-more {
  font-size: 0.62rem;
  font-weight: 700;
  line-height: 1;
  color: var(--text-dim);
}

.cal-day-title .small {
  font-weight: 600;
}

.cal-entry:hover {
  text-decoration: none;
}

.cal-entry .badge {
  margin-left: 0.3rem;
}

.cal-day-foot {
  padding: 0.6rem 0.85rem 0.85rem;
}

.cal-day-panel .link-btn {
  padding: 0 0.25rem;
  font: inherit;
  font-weight: 700;
}
</style>

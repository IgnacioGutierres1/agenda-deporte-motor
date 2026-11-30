<template>
  <section v-if="rows.length" class="day-summary card flush" data-test="day-summary">
    <h2 class="card-title day-summary-title">
      <AppIcon name="trophy" :size="18" />
      {{ title }}
    </h2>
    <ul class="list-card inset">
      <li v-for="r in shown" :key="r.item.session.id">
        <RouterLink :to="link(r)" class="list-row day-summary-row" :data-kind="r.kind">
          <SeriesCrest :series="r.item.series" :size="28" />
          <span class="grow">
            <span class="block">
              <strong>{{ r.item.series.shortName || r.item.series.name }}</strong> · {{ r.item.session.name }}
              <span class="small dim">{{ when(r) }}</span>
            </span>
            <span v-if="r.state === 'ok'" class="block small day-summary-result">{{ r.line }}</span>
            <span v-else-if="r.state === 'cargando'" class="block small dim">Buscando el resultado…</span>
            <span v-else class="block small dim">Terminó · resultado todavía no publicado</span>
          </span>
          <AppIcon name="chevron" :size="16" class="dim" />
        </RouterLink>
      </li>
    </ul>
    <button
      v-if="collapsed"
      type="button"
      class="day-summary-more small"
      aria-expanded="false"
      data-test="day-summary-all"
      @click="expand"
    >
      Ver todo lo que pasó ({{ rows.length }})
    </button>
    <button
      v-else-if="mainRows.length && otherRows.length"
      type="button"
      class="day-summary-more small"
      :aria-expanded="showOthers"
      data-test="day-summary-more"
      @click="showOthers = !showOthers"
    >
      {{ showOthers ? 'Ocultar prácticas' : `Ver también las prácticas (${otherRows.length})` }}
    </button>
  </section>
</template>

<script lang="ts">
import { defineComponent, type PropType } from 'vue';
import { mapActions, mapState } from 'pinia';
import { DateTime } from 'luxon';
import AppIcon from './AppIcon.vue';
import SeriesCrest from './SeriesCrest.vue';
import { useResultsStore } from '../stores/results.ts';
import { useSettingsStore } from '../stores/settings.ts';
import type { GridItem } from '../lib/grid.ts';
import { buildDaySummary, summaryResultsToLoad, type SummaryRow } from '../lib/daySummary.ts';

/** Renglones a la vista mientras el día sigue (lo más reciente): el resto, con "Ver todo lo que pasó". */
const COMPACT_ROWS = 3;

/**
 * "Lo que pasó": las sesiones ya terminadas del día (o de la semana) con su resultado en una línea. Primero carreras
 * y clasificaciones; las prácticas, a pedido. Cada renglón lleva al resultado completo.
 * Mientras quedan sesiones por correr (compact), muestra solo lo último para no tapar lo que viene.
 */
export default defineComponent({
  name: 'DaySummary',
  components: { AppIcon, SeriesCrest },
  props: {
    /** Sesiones del período (ya filtradas y ordenadas por hora). */
    items: { type: Array as PropType<GridItem[]>, required: true },
    title: { type: String, required: true },
    /** Mostrar el día además de la hora (vista "Semana"). */
    showDay: { type: Boolean, default: false },
    /** Día elegido (YYYY-MM-DD): una sesión que empezó el día anterior muestra también su día. */
    date: { type: String, default: '' },
    /** Todavía quedan sesiones por correr: solo lo más reciente, el resto a pedido. */
    compact: { type: Boolean, default: false },
  },
  data() {
    return { showOthers: false, expanded: false };
  },
  computed: {
    ...mapState(useResultsStore, { resultsMap: 'results' }),
    ...mapState(useSettingsStore, ['timeZone']),
    rows(): SummaryRow[] {
      return buildDaySummary(this.items, this.resultsMap);
    },
    mainRows(): SummaryRow[] {
      return this.rows.filter((r) => r.kind !== 'otra');
    },
    otherRows(): SummaryRow[] {
      return this.rows.filter((r) => r.kind === 'otra');
    },
    /** Sin carreras ni clasificaciones terminadas (un viernes de prácticas), las prácticas van directo. */
    full(): SummaryRow[] {
      if (!this.mainRows.length || this.showOthers) return this.rows;
      return this.mainRows;
    },
    /** Acotado: las últimas carreras o clasificaciones (o sesiones, si no hubo), hasta COMPACT_ROWS. */
    collapsed(): boolean {
      return this.compact && !this.expanded && this.rows.length > COMPACT_ROWS;
    },
    shown(): SummaryRow[] {
      if (!this.collapsed) return this.full;
      return (this.mainRows.length ? this.mainRows : this.rows).slice(-COMPACT_ROWS);
    },
    /** Archivos de resultados a bajar (uno por evento). */
    toLoadKey(): string {
      return summaryResultsToLoad(this.items)
        .map((x) => `${x.seriesId}/${x.eventId}`)
        .join(' ');
    },
  },
  watch: {
    toLoadKey: {
      immediate: true,
      handler() {
        for (const x of summaryResultsToLoad(this.items)) void this.loadResults(x.seriesId, x.eventId);
      },
    },
  },
  methods: {
    ...mapActions(useResultsStore, ['loadResults']),
    /** "Ver todo lo que pasó": todo, prácticas incluidas. */
    expand() {
      this.expanded = true;
      this.showOthers = true;
    },
    when(r: SummaryRow): string {
      const start = DateTime.fromISO(r.item.session.startUtc, { zone: 'utc' }).setZone(this.timeZone).setLocale('es-AR');
      const otherDay = !!this.date && start.toISODate() !== this.date;
      return this.showDay || otherDay ? start.toFormat('ccc HH:mm').replace('.', '') : start.toFormat('HH:mm');
    },
    link(r: SummaryRow): string {
      return `/evento/${r.item.session.eventId}?tab=resultados&session=${r.item.session.id}`;
    },
  },
});
</script>

<style>
.day-summary {
  margin: 0 0 0.75rem;
}

.day-summary-title {
  display: flex;
  align-items: center;
  gap: 0.45rem;
}

.day-summary-title svg {
  color: var(--accent);
}

.day-summary-row:hover {
  text-decoration: none;
}

.day-summary-result {
  margin-top: 0.15rem;
  color: var(--text);
  font-weight: 600;
  overflow-wrap: anywhere;
}

.day-summary-more {
  display: block;
  width: 100%;
  min-height: 44px;
  padding: 0.5rem 0.85rem;
  border: none;
  border-top: 1px solid var(--border);
  background: transparent;
  color: var(--accent);
  font-weight: 700;
  text-align: left;
}
</style>

<template>
  <section class="session-timeline card flush" data-test="timeline">
    <ul class="event-card-rows">
      <!-- Lo ya terminado (resumido en "Lo que pasó") va plegado mientras quedan sesiones por correr -->
      <li v-if="canFold" class="timeline-finished">
        <button
          type="button"
          class="timeline-finished-btn small"
          :aria-expanded="showFinished"
          data-test="timeline-finished"
          @click="showFinished = !showFinished"
        >
          <span class="grow">{{ showFinished ? 'Ocultar las que ya terminaron' : `Ya terminaron ${hiddenCount} · Mostrar` }}</span>
          <AppIcon name="chevron" :size="16" class="chev" :class="{ open: showFinished }" />
        </button>
      </li>
      <template v-for="g in groups" :key="g.date">
        <li v-if="showDayHeaders" class="session-day-head">{{ g.label }}</li>
        <li
          v-for="item in g.items"
          :key="item.session.id"
          class="session-line timeline-line"
          :class="{ live: item.live, finished: item.finished, next: item.session.id === nextId }"
        >
          <button type="button" class="session-line-btn" @click="$emit('select', item)">
            <span class="session-time">
              <template v-if="item.live"><span class="live-dot" />En vivo</template>
              <template v-else>
                <strong>{{ time(item.session.startUtc) }}</strong>
                <span v-if="item.finished" class="small dim">Final</span>
              </template>
            </span>
            <SeriesCrest :series="item.series" :size="26" class="timeline-crest" />
            <span class="session-info grow">
              <span class="session-name">
                <span class="timeline-series">{{ item.series.shortName || item.series.name }}</span>
                · {{ item.session.name }}
                <AppIcon
                  v-if="followed(item)"
                  name="star"
                  :size="13"
                  filled
                  class="timeline-star"
                  aria-label="La seguís"
                />
              </span>
              <span class="session-sub small dim">
                <span v-if="lateNight(item.session.startUtc)" class="late-tag" title="De madrugada en tu zona horaria">
                  <AppIcon name="moon" :size="12" />madrugada
                </span>
                <template v-if="lateNight(item.session.startUtc)"> · </template>
                <template v-if="item.event">{{ item.event.name }} · </template>{{ broadcast(item) }}
              </span>
              <!-- Debajo del nombre (y no a la derecha) para que el nombre no se apriete en varios renglones -->
              <span v-if="item.session.id === nextId || item.session.changedAt" class="timeline-badges">
                <CountdownBadge v-if="item.session.id === nextId" :start-utc="item.session.startUtc" :end-utc="item.session.endUtc" />
                <span v-if="item.session.changedAt" class="badge badge-warn">Cambió</span>
              </span>
            </span>
            <span v-if="item.finished && item.session.hasResults" class="session-flags">
              <span class="results-dot" title="Con resultados" />
            </span>
          </button>
        </li>
      </template>
    </ul>
  </section>
</template>

<script lang="ts">
import { defineComponent, type PropType } from 'vue';
import { mapState } from 'pinia';
import { DateTime } from 'luxon';
import AppIcon from './AppIcon.vue';
import CountdownBadge from './CountdownBadge.vue';
import SeriesCrest from './SeriesCrest.vue';
import { useSettingsStore } from '../stores/settings.ts';
import type { GridItem } from '../lib/grid.ts';
import { groupSessionsByDay, isLateNight, type SessionDayGroup } from '../lib/agenda.ts';

/**
 * Agenda "Por hora": todas las sesiones del día (o del finde) en una sola lista, en orden de hora, sin importar la
 * categoría. Cada renglón lleva el escudo y el nombre de la categoría para ubicarla de un vistazo.
 * Usa los mismos renglones que las tarjetas por evento (estilos de EventCard).
 */
export default defineComponent({
  name: 'SessionTimeline',
  components: { AppIcon, CountdownBadge, SeriesCrest },
  props: {
    /** Sesiones ya ordenadas por hora. */
    items: { type: Array as PropType<GridItem[]>, required: true },
    /** Separar por día con subtítulos "Viernes 13" (vista "Finde"). */
    showDay: { type: Boolean, default: false },
    /** Sesión a destacar con su cuenta regresiva (la próxima del período). */
    nextId: { type: String, default: '' },
    /** Categorías seguidas (se marcan con una estrella). */
    followedIds: { type: Array as PropType<string[]>, default: () => [] },
    /**
     * Plegar las sesiones terminadas (si todavía quedan por correr): con el día avanzado, lo próximo queda arriba
     * en lugar de debajo de todo lo que ya pasó.
     */
    collapseFinished: { type: Boolean, default: false },
  },
  emits: ['select'],
  data() {
    return { showFinished: false };
  },
  computed: {
    ...mapState(useSettingsStore, ['timeZone']),
    /** Se pliega solo si hay algo terminado y algo por correr (un día ya terminado se ve entero). */
    canFold(): boolean {
      return this.collapseFinished && this.items.some((i) => i.finished) && this.items.some((i) => !i.finished);
    },
    folding(): boolean {
      return this.canFold && !this.showFinished;
    },
    visibleItems(): GridItem[] {
      return this.folding ? this.items.filter((i) => !i.finished) : this.items;
    },
    hiddenCount(): number {
      return this.items.length - this.visibleItems.length;
    },
    groups(): SessionDayGroup[] {
      return groupSessionsByDay(this.visibleItems, this.timeZone);
    },
    /** Subtítulos por día en "Finde" o si alguna sesión empezó el día anterior (cruza la medianoche). */
    showDayHeaders(): boolean {
      return this.showDay || this.groups.length > 1;
    },
    followedSet(): Set<string> {
      return new Set(this.followedIds);
    },
  },
  methods: {
    time(iso: string): string {
      return DateTime.fromISO(iso, { zone: 'utc' }).setZone(this.timeZone).toFormat('HH:mm');
    },
    lateNight(iso: string): boolean {
      return isLateNight(iso, this.timeZone);
    },
    broadcast(item: GridItem): string {
      return item.session.broadcast.length ? item.session.broadcast.join(', ') : 'TV a confirmar';
    },
    followed(item: GridItem): boolean {
      return this.followedSet.has(item.series.id);
    },
  },
});
</script>

<style>
.session-timeline {
  margin: 0 0 0.75rem;
  overflow: hidden;
}

.timeline-line .session-line-btn {
  gap: 0.6rem;
}

.timeline-crest {
  flex: none;
}

.timeline-series {
  font-weight: 800;
}

.timeline-star {
  color: var(--accent);
  vertical-align: -1px;
  margin-left: 0.15rem;
}

.session-line.finished .timeline-series {
  color: var(--text-dim);
}

.timeline-badges {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.3rem;
  margin-top: 0.25rem;
}

.timeline-finished + .session-line,
.timeline-finished + .session-day-head {
  border-top: 1px solid var(--border);
}

.timeline-finished-btn {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  width: 100%;
  min-height: 44px;
  padding: 0.5rem 0.85rem;
  border: none;
  background: var(--bg-elev-2);
  color: var(--text-dim);
  font-weight: 700;
  text-align: left;
}
</style>

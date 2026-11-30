<template>
  <div class="notify-scope" role="radiogroup" aria-label="De qué avisar">
    <label class="notify-option" :class="{ on: mode === 'seguidas' }">
      <input type="radio" :name="uid" value="seguidas" :checked="mode === 'seguidas'" :disabled="disabled" @change="setMode('seguidas')" />
      <span class="grow">
        <strong>De todo lo que seguís</strong>
        <span v-if="recommend" class="badge badge-ok notify-reco">Recomendado</span>
        <span class="notify-option-sub small dim">
          {{ followed.length === 1 ? '1 categoría' : `${followed.length} categorías` }}
        </span>
      </span>
    </label>
    <label class="notify-option" :class="{ on: mode === 'elegidas' }">
      <input type="radio" :name="uid" value="elegidas" :checked="mode === 'elegidas'" :disabled="disabled" @change="setMode('elegidas')" />
      <span class="grow">
        <strong>Solo de algunas</strong>
        <span class="notify-option-sub small dim">Elegí de cuáles, entre las que seguís.</span>
      </span>
    </label>

    <div v-if="mode === 'elegidas'" class="notify-chips" role="group" aria-label="Categorías con aviso" data-test="notify-chips">
      <button
        v-for="id in followed"
        :key="id"
        type="button"
        class="pill notify-chip"
        :class="{ active: chosen.includes(id) }"
        :aria-pressed="chosen.includes(id)"
        :disabled="disabled"
        @click="toggle(id)"
      >
        <AppIcon :name="chosen.includes(id) ? 'check' : 'plus'" :size="14" />
        {{ nameOf(id) }}
      </button>
    </div>

    <p class="small notify-estimate" data-test="notify-estimate">{{ estimate }}</p>
  </div>
</template>

<script lang="ts">
import { defineComponent, type PropType } from 'vue';
import { mapState } from 'pinia';
import AppIcon from './AppIcon.vue';
import { useScheduleStore } from '../stores/schedule.ts';
import type { NotifyMode } from '../stores/settings.ts';
import { estimateText, upcomingSessionCount } from '../lib/onboarding.ts';

let instances = 0;

/**
 * De qué avisar: de todo lo que se sigue, o solo de algunas de esas categorías, con cuántos avisos serían en la
 * semana (para que "de todo" con muchas categorías no sorprenda). Funciona con v-model:mode y v-model:chosen.
 */
export default defineComponent({
  name: 'NotifyScope',
  components: { AppIcon },
  props: {
    mode: { type: String as PropType<NotifyMode>, required: true },
    chosen: { type: Array as PropType<string[]>, required: true },
    /** Categorías de interés (las seguidas y las de los pilotos y equipos seguidos). */
    followed: { type: Array as PropType<string[]>, required: true },
    disabled: { type: Boolean, default: false },
    /** Marcar "De todo lo que seguís" como lo recomendado. */
    recommend: { type: Boolean, default: false },
  },
  emits: ['update:mode', 'update:chosen'],
  data() {
    // Nombre propio del grupo de radios: puede haber más de una instancia en pantalla.
    return { uid: `notify-scope-${++instances}` };
  },
  computed: {
    ...mapState(useScheduleStore, ['schedule', 'now', 'seriesById']),
    /** Categorías de las que se avisaría con lo elegido. */
    effective(): string[] {
      return this.mode === 'elegidas' ? this.followed.filter((id) => this.chosen.includes(id)) : this.followed;
    },
    estimate(): string {
      if (this.mode === 'elegidas' && !this.effective.length) return 'Elegí al menos una categoría.';
      return estimateText(upcomingSessionCount(this.schedule?.sessions ?? [], this.effective, this.now));
    },
  },
  methods: {
    nameOf(id: string): string {
      const s = this.seriesById.get(id);
      return s?.shortName || s?.name || id;
    },
    setMode(mode: NotifyMode) {
      this.$emit('update:mode', mode);
      // Al pasar a "Solo de algunas" sin ninguna elegida de las que se siguen, arrancan todas marcadas: se destilda lo que sobra.
      // (Se mira lo elegido y no `effective`: el modo nuevo todavía no llegó por la prop.)
      if (mode === 'elegidas' && !this.followed.some((id) => this.chosen.includes(id))) this.$emit('update:chosen', [...this.followed]);
    },
    toggle(id: string) {
      this.$emit('update:chosen', this.chosen.includes(id) ? this.chosen.filter((x) => x !== id) : [...this.chosen, id]);
    },
  },
});
</script>

<style>
.notify-scope {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.notify-option {
  display: flex;
  align-items: flex-start;
  gap: 0.6rem;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--border);
  border-radius: 12px;
  cursor: pointer;
}

.notify-option.on {
  border-color: var(--accent);
}

.notify-option input {
  width: 20px;
  height: 20px;
  margin: 0.1rem 0 0;
  accent-color: var(--accent);
  flex: none;
}

.notify-reco {
  margin-left: 0.4rem;
  vertical-align: 1px;
}

.notify-option-sub {
  display: block;
  margin-top: 0.1rem;
}

.notify-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  padding: 0.2rem 0 0.1rem;
}

/* Elegidas: el estilo de pastilla activa de la app (.pill.active), con el tilde en verde. */
.notify-chip.active svg {
  color: var(--accent);
}

.notify-estimate {
  margin: 0.1rem 0 0;
}
</style>

<template>
  <BottomSheet :open="open" :title="title" @close="dismiss">
    <!-- Paso 1: qué categorías seguir (de a una, por grupo o todas) -->
    <div v-if="step === 'seguir'" class="chooser" data-test="chooser-follow">
      <p class="small chooser-intro">
        Lo que sigas va primero en la Agenda y te podemos avisar antes de cada sesión. Lo cambiás cuando quieras con ★.
      </p>
      <button
        type="button"
        class="pill chooser-all"
        :class="{ active: allSelected }"
        :aria-pressed="allSelected"
        data-test="chooser-all"
        @click="toggleAll"
      >
        <AppIcon name="star" :size="15" :filled="allSelected" />
        {{ allSelected ? `Seguís todas (${seriesList.length})` : `Seguir todas las categorías (${seriesList.length})` }}
      </button>

      <section v-for="g in groups" :key="g.key" class="chooser-group" :data-test="`chooser-group-${g.key}`">
        <div class="chooser-group-head">
          <h3 class="section-title">{{ g.label }}</h3>
          <button v-if="g.key !== 'populares'" type="button" class="chooser-group-toggle" @click="toggleGroup(g.items)">
            {{ groupAll(g.items) ? 'Ninguna' : 'Todas' }}
          </button>
        </div>
        <div class="chooser-chips">
          <button
            v-for="s in g.items"
            :key="s.id"
            type="button"
            class="pill chooser-chip"
            :class="{ active: draft.includes(s.id) }"
            :aria-pressed="draft.includes(s.id)"
            :title="s.name"
            @click="toggle(s.id)"
          >
            <AppIcon name="star" :size="14" :filled="draft.includes(s.id)" />
            {{ s.shortName || s.name }}
          </button>
        </div>
      </section>

      <div class="chooser-footer">
        <button type="button" class="btn btn-primary btn-block" :disabled="!canSave" data-test="chooser-save" @click="saveFollow">
          {{ saveLabel }}
        </button>
        <button v-if="purpose === 'bienvenida'" type="button" class="btn btn-ghost btn-block btn-small" @click="dismiss">
          Ahora no
        </button>
      </div>
    </div>

    <!-- Paso 2: avisos antes de cada sesión -->
    <div v-else class="chooser" data-test="chooser-notify">
      <template v-if="support === 'ios-install'">
        <p>Para recibir avisos en el iPhone hay que instalar la app.</p>
        <p class="small">
          En Safari: Compartir → <strong>Agregar a inicio</strong>. Después, desde la app instalada, activalos en
          Ajustes → Avisos (iOS 16.4 o posterior).
        </p>
        <button type="button" class="btn btn-primary btn-block" @click="notNow">Entendido</button>
      </template>
      <template v-else>
        <p class="chooser-question">¿Te avisamos antes de cada sesión?</p>
        <NotifyScope
          v-if="followed.length > 1"
          v-model:mode="notifyModeDraft"
          v-model:chosen="notifyChosenDraft"
          :followed="followed"
          :disabled="busy"
          recommend
        />
        <p v-else class="small" data-test="notify-single">
          De <strong>{{ followedNames }}</strong>. {{ singleEstimate }}
        </p>
        <label class="field">
          <span>Anticipación</span>
          <select v-model.number="leadDraft" class="input" :disabled="busy" aria-label="Anticipación de los avisos">
            <option v-for="m in leads" :key="m" :value="m">{{ leadText(m) }}</option>
          </select>
        </label>
        <p class="small dim chooser-foot">Lo cambiás cuando quieras en Ajustes → Avisos.</p>
        <p v-if="error" class="small error-text" role="alert">{{ error }}</p>
        <div class="chooser-footer">
          <button type="button" class="btn btn-primary btn-block" :disabled="busy || !notifyTargets.length" data-test="notify-enable" @click="activate">
            <AppIcon name="bolt" :size="18" /> {{ busy ? 'Activando…' : 'Activar avisos' }}
          </button>
          <button type="button" class="btn btn-ghost btn-block btn-small" :disabled="busy" @click="notNow">Ahora no</button>
        </div>
      </template>
    </div>
  </BottomSheet>
</template>

<script lang="ts">
import { defineComponent, type PropType } from 'vue';
import { mapActions, mapState, mapWritableState } from 'pinia';
import { GROUP_LABELS, type Series } from '@dm/shared';
import AppIcon from './AppIcon.vue';
import BottomSheet from './BottomSheet.vue';
import NotifyScope from './NotifyScope.vue';
import { useScheduleStore } from '../stores/schedule.ts';
import { useSettingsStore, type NotifyMode } from '../stores/settings.ts';
import { GROUP_ORDER, seriesSort } from '../lib/grid.ts';
import { estimateText, STARTER_SERIES, upcomingSessionCount } from '../lib/onboarding.ts';
import { enablePush, LEAD_OPTIONS, leadLabel, pushSupport, type PushSupport } from '../lib/push.ts';
import type { ChooserPurpose } from '../lib/chooser.ts';

interface ChooserGroup {
  key: string;
  label: string;
  items: Series[];
}

/**
 * Elegir qué seguir y los avisos, en una hoja:
 * - 'bienvenida': la primera vez (sin nada seguido). Categorías de a una, por grupo o todas; después, los avisos.
 * - 'editar': las mismas categorías para sumar o quitar varias de una vez (desde Siguiendo).
 * - 'avisos': solo el ofrecimiento de avisos (al seguir la primera categoría).
 * Lo elegido se aplica al confirmar; cerrar sin confirmar no cambia nada. Emite `close` con un mensaje para mostrar
 * (o vacío).
 */
export default defineComponent({
  name: 'FollowChooser',
  components: { AppIcon, BottomSheet, NotifyScope },
  props: {
    open: { type: Boolean, default: false },
    purpose: { type: String as PropType<ChooserPurpose>, default: 'bienvenida' },
  },
  emits: ['close'],
  data() {
    return {
      step: 'seguir' as 'seguir' | 'avisos',
      /** Categorías marcadas (todavía sin aplicar). */
      draft: [] as string[],
      notifyModeDraft: 'seguidas' as NotifyMode,
      notifyChosenDraft: [] as string[],
      leadDraft: 30,
      support: 'unsupported' as PushSupport,
      busy: false,
      error: '',
      leads: LEAD_OPTIONS,
    };
  },
  computed: {
    ...mapState(useScheduleStore, ['schedule', 'now', 'seriesById']),
    ...mapState(useSettingsStore, ['followedSeries', 'followedSeriesIds', 'notifySeriesIds', 'notifyAsked', 'timeZone']),
    ...mapWritableState(useSettingsStore, ['onboarded', 'notifyEnabled', 'notifyLead']),
    title(): string {
      if (this.step === 'avisos') return 'Avisos';
      return this.purpose === 'bienvenida' ? 'Elegí qué seguís' : 'Categorías que seguís';
    },
    seriesList(): Series[] {
      return (this.schedule?.series ?? []).filter((s) => s.enabled).sort(seriesSort);
    },
    groups(): ChooserGroup[] {
      const byId = new Map(this.seriesList.map((s) => [s.id, s]));
      // Las de "Empezá por acá" primero (algunas tienen otro id en datos viejos o de prueba).
      const popular = STARTER_SERIES.map(({ ids }) => ids.map((id) => byId.get(id)).find(Boolean)).filter((s): s is Series => !!s);
      const out: ChooserGroup[] = popular.length ? [{ key: 'populares', label: 'Populares', items: popular }] : [];
      for (const g of GROUP_ORDER) {
        const items = this.seriesList.filter((s) => s.group === g);
        if (items.length) out.push({ key: g, label: GROUP_LABELS[g], items });
      }
      return out;
    },
    allSelected(): boolean {
      return this.seriesList.length > 0 && this.seriesList.every((s) => this.draft.includes(s.id));
    },
    /** En la bienvenida hace falta elegir al menos una; al editar, se puede dejar de seguir todas. */
    canSave(): boolean {
      return this.purpose === 'editar' || this.draft.length > 0;
    },
    saveLabel(): string {
      if (this.purpose === 'editar') return 'Guardar';
      const n = this.draft.length;
      if (!n) return 'Elegí al menos una';
      return n === 1 ? 'Seguir 1 categoría' : `Seguir ${n} categorías`;
    },
    /** Categorías de interés para los avisos (las seguidas y las de pilotos y equipos seguidos). */
    followed(): string[] {
      return this.followedSeriesIds;
    },
    followedNames(): string {
      return this.followed.map((id) => this.seriesById.get(id)?.shortName || id).join(', ');
    },
    /** Categorías de las que se avisaría con lo elegido en este paso. */
    notifyTargets(): string[] {
      if (this.followed.length > 1 && this.notifyModeDraft === 'elegidas') {
        return this.followed.filter((id) => this.notifyChosenDraft.includes(id));
      }
      return this.followed;
    },
    singleEstimate(): string {
      return estimateText(upcomingSessionCount(this.schedule?.sessions ?? [], this.followed, this.now));
    },
  },
  watch: {
    open: {
      immediate: true,
      handler(open: boolean) {
        if (!open) return;
        this.step = this.purpose === 'avisos' ? 'avisos' : 'seguir';
        this.draft = [...this.followedSeries];
        this.notifyModeDraft = useSettingsStore().notifyMode;
        this.notifyChosenDraft = [...useSettingsStore().notifyChosen];
        this.leadDraft = this.notifyLead;
        this.support = pushSupport();
        this.busy = false;
        this.error = '';
      },
    },
  },
  methods: {
    ...mapActions(useSettingsStore, ['setFollowedSeries', 'setNotifyScope']),
    leadText(m: number): string {
      return leadLabel(m);
    },
    toggle(id: string) {
      this.draft = this.draft.includes(id) ? this.draft.filter((x) => x !== id) : [...this.draft, id];
    },
    toggleAll() {
      this.draft = this.allSelected ? [] : this.seriesList.map((s) => s.id);
    },
    groupAll(items: Series[]): boolean {
      return items.every((s) => this.draft.includes(s.id));
    },
    toggleGroup(items: Series[]) {
      const ids = items.map((s) => s.id);
      this.draft = this.groupAll(items) ? this.draft.filter((id) => !ids.includes(id)) : [...new Set([...this.draft, ...ids])];
    },
    /** Avisos: se ofrecen si se pueden activar acá (o explicar cómo, en iPhone) y todavía no están activos. */
    offerNotify(): boolean {
      if (this.notifyEnabled || !this.followed.length) return false;
      if (this.support !== 'ok' && this.support !== 'ios-install') return false;
      return this.purpose === 'bienvenida' || !this.notifyAsked;
    },
    saveFollow() {
      if (!this.canSave) return;
      this.setFollowedSeries(this.draft);
      if (this.purpose === 'bienvenida') this.onboarded = true;
      if (this.offerNotify()) {
        this.step = 'avisos';
        this.notifyModeDraft = 'seguidas';
        return;
      }
      const n = this.followedSeries.length;
      this.$emit('close', this.purpose === 'bienvenida' ? `Listo: seguís ${n === 1 ? '1 categoría' : `${n} categorías`}.` : '');
    },
    async activate() {
      this.busy = true;
      this.error = '';
      useSettingsStore().notifyAsked = true;
      if (this.followed.length > 1) this.setNotifyScope(this.notifyModeDraft, this.notifyChosenDraft);
      else this.setNotifyScope('seguidas');
      this.notifyLead = this.leadDraft;
      try {
        await enablePush({ seriesIds: this.notifySeriesIds, leadMinutes: this.notifyLead, timeZone: this.timeZone });
        this.notifyEnabled = true;
        this.$emit('close', `Avisos activados: te avisamos ${leadLabel(this.notifyLead)} de cada sesión.`);
      } catch (e) {
        this.notifyEnabled = false;
        this.error = (e as Error).message;
        this.support = pushSupport();
      } finally {
        this.busy = false;
      }
    },
    notNow() {
      useSettingsStore().notifyAsked = true;
      this.$emit('close', '');
    },
    /** Cerrar (✕, fondo o "Ahora no"): la bienvenida no vuelve a aparecer y los avisos no se vuelven a ofrecer. */
    dismiss() {
      if (this.busy) return;
      if (this.purpose === 'bienvenida') this.onboarded = true;
      if (this.step === 'avisos') useSettingsStore().notifyAsked = true;
      this.$emit('close', '');
    },
  },
});
</script>

<style>
.chooser-intro {
  margin: 0 0 0.75rem;
}

.chooser-all {
  width: 100%;
  justify-content: center;
  min-height: 42px;
}

/* Elegidas: el estilo de pastilla activa de la app (.pill.active); la estrella, dorada. */
.chooser-all svg,
.chooser-chip svg {
  color: var(--warn);
}

.chooser-group-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
}

.chooser-group-head .section-title {
  margin: 1rem 0 0.45rem;
}

.chooser-group-toggle {
  padding: 0.25rem 0;
  border: none;
  background: none;
  color: var(--link);
  font: inherit;
  font-size: 0.85rem;
  font-weight: 700;
}

.chooser-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}

/* Botón de confirmar siempre a la vista al pie de la hoja, aunque la lista sea larga. */
.chooser-footer {
  position: sticky;
  bottom: calc(-1rem - var(--safe-bottom));
  margin: 1rem calc(-1rem - var(--safe-right)) calc(-1rem - var(--safe-bottom)) calc(-1rem - var(--safe-left));
  padding: 0.6rem calc(1rem + var(--safe-right)) calc(0.75rem + var(--safe-bottom)) calc(1rem + var(--safe-left));
  background: var(--bg-elev);
  border-top: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.chooser-question {
  margin: 0 0 0.6rem;
  font-weight: 700;
}

.chooser-foot {
  margin: 0.25rem 0 0;
}
</style>

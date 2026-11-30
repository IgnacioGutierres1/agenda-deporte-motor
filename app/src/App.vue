<template>
  <div class="shell">
    <header class="app-header">
      <div class="app-header-inner">
        <button v-if="!isRoot" class="icon-btn" type="button" aria-label="Volver" @click="back">
          <AppIcon name="back" />
        </button>
        <div class="grow header-titles">
          <div v-if="isHome" class="brand" aria-label="Grid Agenda">GRID<span>AGENDA</span></div>
          <div v-else class="app-title" :class="{ big: isRoot }">{{ title }}</div>
          <!-- En escritorio la marca va arriba del riel lateral: el encabezado de la portada muestra el título. -->
          <div v-if="isHome" class="app-title big home-title">{{ title }}</div>
          <div v-if="loading" class="app-sub">Actualizando…</div>
        </div>
        <RouterLink
          v-if="isHome"
          to="/en-vivo"
          class="icon-btn live-btn rail-dup"
          :class="{ on: liveCount > 0 }"
          :aria-label="liveCount ? `En vivo: ${liveCount} sesiones` : 'En vivo'"
          title="En vivo"
        >
          <AppIcon name="live" />
          <span v-if="liveCount" class="live-dot-badge" />
        </RouterLink>
        <RouterLink
          v-if="isHome"
          to="/exportar"
          class="icon-btn rail-dup"
          aria-label="Exportar o cargar en el calendario"
          title="Exportar / calendario"
        >
          <!-- No el ícono de calendario: ese abre el calendario del mes, junto a la franja de días. -->
          <AppIcon name="share" />
        </RouterLink>
        <button class="icon-btn rail-dup" type="button" aria-label="Menú" title="Menú" @click="menuOpen = true">
          <AppIcon name="menu" />
        </button>
      </div>
    </header>

    <div v-if="error && hasData" class="offline-banner" role="status">
      No se pudo actualizar: {{ error }} Se muestra la última copia guardada.
    </div>

    <!-- Dirección anterior (github.io) con el dominio propio ya activo: invita a pasarse sin perder lo guardado. -->
    <div v-if="moveNotice" class="move-banner" role="status" data-test="move-banner">
      <span class="grow">
        <strong>Grid Agenda tiene dirección nueva: {{ appHost }}</strong>
        <span class="block small">Esta dirección ya no recibe versiones nuevas. Pasate con tus categorías y ajustes, e instalala desde ahí.</span>
      </span>
      <a :href="moveHref" class="btn btn-primary btn-small" target="_blank" rel="noopener" data-test="move-link">Pasarme</a>
      <button type="button" class="icon-btn" aria-label="Cerrar aviso" @click="moveNotice = false">
        <AppIcon name="close" :size="18" />
      </button>
    </div>
    <div v-else-if="moveMessage" class="move-banner" role="status" data-test="move-result">
      <span class="grow">{{ moveMessage }}</span>
      <button type="button" class="icon-btn" aria-label="Cerrar aviso" @click="moveMessage = ''">
        <AppIcon name="close" :size="18" />
      </button>
    </div>
    <!-- Resultado de la bienvenida o de activar los avisos. -->
    <div v-else-if="flash" class="move-banner" role="status" data-test="flash">
      <span class="grow">{{ flash }}</span>
      <button type="button" class="icon-btn" aria-label="Cerrar aviso" @click="flash = ''">
        <AppIcon name="close" :size="18" />
      </button>
    </div>

    <main class="app-main">
      <RouterView />
    </main>

    <nav class="bottom-nav" aria-label="Secciones">
      <!-- Solo en escritorio (riel lateral): marca arriba de las secciones. -->
      <RouterLink to="/" class="rail-only rail-brand" aria-label="Grid Agenda: agenda">
        <span class="rail-brand-full">GRID<span>AGENDA</span></span>
        <span class="rail-brand-mono" aria-hidden="true">G<span>A</span></span>
      </RouterLink>
      <RouterLink
        v-for="item in nav"
        :key="item.to"
        :to="item.to"
        class="nav-item"
        :class="{ active: isActive(item) }"
      >
        <AppIcon :name="item.icon" :filled="item.icon === 'star' && isActive(item)" />
        <span>{{ item.label }}</span>
      </RouterLink>
      <!-- Solo en escritorio: lo que en el celular está en el encabezado. -->
      <span class="rail-only rail-sep" aria-hidden="true" />
      <RouterLink to="/en-vivo" class="nav-item rail-only rail-extra live-btn"
        :class="{ on: liveCount > 0 }"
        :aria-label="liveCount ? `En vivo: ${liveCount} sesiones` : undefined"
      >
        <AppIcon name="live" />
        <span>En vivo</span>
        <span v-if="liveCount" class="live-dot-badge" />
      </RouterLink>
      <RouterLink to="/exportar" class="nav-item rail-only rail-extra">
        <AppIcon name="share" />
        <span>Exportar</span>
      </RouterLink>
      <button type="button" class="nav-item rail-only rail-extra rail-menu" @click="menuOpen = true">
        <AppIcon name="menu" />
        <span>Menú</span>
      </button>
    </nav>

    <BottomSheet :open="menuOpen" title="Menú" @close="menuOpen = false">
      <ul class="list-card menu-list">
        <li>
          <button type="button" class="list-row menu-row" :disabled="refreshing" @click="refresh">
            <AppIcon name="refresh" :class="{ spin: refreshing }" />
            <span class="grow">
              Actualizar
              <span class="block small dim">{{ generatedAt ? `Datos de ${dataAge}` : 'Sin datos todavía' }}</span>
              <span v-if="refreshMessage" class="block small" :class="refreshError ? 'error-text' : 'accent-text'" role="status">
                {{ refreshMessage }}
              </span>
            </span>
          </button>
        </li>
        <li v-for="m in menu" :key="m.to">
          <RouterLink :to="m.to" class="list-row menu-row" @click="menuOpen = false">
            <AppIcon :name="m.icon" />
            <span class="grow">
              {{ m.label }}
              <span class="block small dim">{{ m.hint }}</span>
            </span>
            <AppIcon name="chevron" :size="16" class="dim" />
          </RouterLink>
        </li>
        <li v-if="canInstall">
          <button type="button" class="list-row menu-row" @click="install">
            <AppIcon name="download" />
            <span class="grow">Instalar la app</span>
          </button>
        </li>
      </ul>
    </BottomSheet>

    <!-- Bienvenida (elegir qué seguir y los avisos), elegir varias categorías u ofrecer los avisos. -->
    <FollowChooser :open="chooserOpen" :purpose="chooserPurpose" @close="closeChooser" />
  </div>
</template>

<script lang="ts">
import { defineComponent } from 'vue';
import { mapActions, mapState } from 'pinia';
import AppIcon from './components/AppIcon.vue';
import BottomSheet from './components/BottomSheet.vue';
import FollowChooser from './components/FollowChooser.vue';
import { useScheduleStore } from './stores/schedule.ts';
import { chooserState, closeChooser, openChooser, type ChooserPurpose } from './lib/chooser.ts';
import { followCount } from './lib/onboarding.ts';
import { timeAgo } from './lib/format.ts';
import { refreshEverything } from './lib/refresh.ts';
import { installState, promptInstall } from './lib/install.ts';
import { navState } from './lib/navState.ts';
import { pushSupport, resyncPushIfStale, syncPush } from './lib/push.ts';
import { startClock } from './lib/clock.ts';
import { useSettingsStore } from './stores/settings.ts';
import { APP_NAME } from './lib/brand.ts';
import { APP_ORIGIN, isLegacyLocation, moveState, moveTarget, newSiteIsLive } from './lib/mudanza.ts';

interface NavItem {
  to: string;
  label: string;
  icon: string;
  /** Rutas (prefijos) que marcan esta pestaña como activa. */
  match: string[];
}

export default defineComponent({
  name: 'App',
  components: { AppIcon, BottomSheet, FollowChooser },
  data() {
    return {
      /** Mensaje de la bienvenida o de los avisos ("Listo: seguís 5 categorías."). */
      flash: '',
      flashTimer: 0 as number,
      /** Detiene el reloj compartido (lib/clock.ts). */
      stopClock: null as (() => void) | null,
      pushTimer: 0 as number,
      menuOpen: false,
      refreshing: false,
      refreshMessage: '',
      refreshError: false,
      /** Aviso de dirección nueva (solo en la dirección anterior, cuando el dominio propio ya responde). */
      moveNotice: false,
      /** Resultado de abrir un enlace de mudanza en esta dirección. */
      moveMessage:
        moveState.result === 'applied'
          ? 'Listo: trajimos tus categorías y ajustes. Los avisos se activan de nuevo acá, en Ajustes.'
          : moveState.result === 'invalid'
            ? 'El enlace de mudanza no traía ajustes válidos; no se cambió nada.'
            : '',
      nav: [
        { to: '/', label: 'Agenda', icon: 'calendar', match: ['/evento', '/exportar', '/en-vivo', '/calendario'] },
        { to: '/noticias', label: 'Noticias', icon: 'news', match: [] },
        { to: '/categorias', label: 'Categorías', icon: 'trophy', match: ['/categoria', '/circuito'] },
        { to: '/siguiendo', label: 'Siguiendo', icon: 'star', match: ['/piloto'] },
        { to: '/buscar', label: 'Buscar', icon: 'search', match: [] },
      ] as NavItem[],
      menu: [
        { to: '/circuitos', label: 'Circuitos', icon: 'flag', hint: 'Todos los del calendario, por país' },
        { to: '/exportar', label: 'Exportar y Google Calendar', icon: 'share', hint: '.ics, carga directa y suscripción' },
        { to: '/auditoria', label: 'Auditoría de fuentes', icon: 'check', hint: 'Estado de cada categoría y su fuente oficial' },
        { to: '/ajustes', label: 'Ajustes', icon: 'gear', hint: 'Tema, zona horaria, categorías y cuentas' },
      ],
    };
  },
  computed: {
    ...mapState(useScheduleStore, ['loading', 'error', 'missing', 'generatedAt', 'hasData', 'now', 'fetchedAt']),
    title(): string {
      return (this.$route.meta.title as string | undefined) ?? APP_NAME;
    },
    /** "gridagenda.com" */
    appHost(): string {
      return APP_ORIGIN.replace(/^https?:\/\//, '');
    },
    /** Enlace al dominio propio con lo guardado en este dispositivo (sin el token de GitHub ni los avisos). */
    moveHref(): string {
      return moveTarget(useSettingsStore().$state);
    },
    isRoot(): boolean {
      return this.$route.meta.root === true;
    },
    isHome(): boolean {
      return this.$route.path === '/';
    },
    dataAge(): string {
      return timeAgo(this.generatedAt, this.now);
    },
    ...mapState(useSettingsStore, ['notifyEnabled', 'notifyLead', 'notifySeriesIds', 'notifyAsked', 'onboarded', 'timeZone']),
    chooserOpen(): boolean {
      return chooserState.open;
    },
    chooserPurpose(): ChooserPurpose {
      return chooserState.purpose;
    },
    /** Cantidad de categorías, pilotos y equipos seguidos. */
    followTotal(): number {
      return followCount(useSettingsStore());
    },
    /**
     * La bienvenida va una sola vez, en la Agenda (no sobre un enlace compartido), a quien todavía no sigue nada.
     * Antes de resolver la primera ruta el router dice "/" (START_LOCATION, sin rutas que coincidan): se espera a
     * que la ruta sea de verdad la Agenda.
     */
    welcomeDue(): boolean {
      const atAgenda = this.$route.matched.length > 0 && this.$route.path === '/';
      return this.hasData && !this.onboarded && this.followTotal === 0 && atAgenda;
    },
    /** Lo que el Worker necesita saber de este dispositivo para avisar. */
    pushPrefsKey(): string {
      return this.notifyEnabled ? `${this.notifySeriesIds.join(',')}|${this.notifyLead}|${this.timeZone}` : '';
    },
    /** Sesiones en curso ahora (para marcar el ícono de En vivo). */
    liveCount(): number {
      const schedule = useScheduleStore().schedule;
      if (!schedule) return 0;
      return schedule.sessions.filter((s) => s.startUtc <= this.now && this.now < s.endUtc).length;
    },
    canInstall(): boolean {
      return installState.event !== null;
    },
  },
  watch: {
    title: {
      immediate: true,
      handler(t: string) {
        document.title = t === 'Agenda' ? APP_NAME : `${t} · ${APP_NAME}`;
      },
    },
    $route() {
      this.menuOpen = false;
    },
    menuOpen(open: boolean) {
      if (open) this.refreshMessage = '';
    },
    welcomeDue: {
      immediate: true,
      handler(due: boolean) {
        if (due && !chooserState.open) openChooser('bienvenida');
      },
    },
    // Al seguir la primera cosa (fuera de la bienvenida), una sola vez: ¿activamos los avisos?
    followTotal(n: number, old: number) {
      if (old !== 0 || n === 0 || chooserState.open) return;
      if (this.notifyEnabled || this.notifyAsked || pushSupport() !== 'ok') return;
      openChooser('avisos');
    },
    // Si cambian las categorías/pilotos/equipos seguidos o la anticipación, se actualiza la suscripción.
    pushPrefsKey(key: string, old: string) {
      if (!key || key === old) return;
      window.clearTimeout(this.pushTimer);
      this.pushTimer = window.setTimeout(() => {
        void syncPush({ seriesIds: this.notifySeriesIds, leadMinutes: this.notifyLead, timeZone: this.timeZone }).catch(() => undefined);
      }, 1500);
    },
  },
  mounted() {
    void this.load();
    // Avisos activados: si cambió el servidor de avisos desde la última vez, se vuelve a registrar el dispositivo.
    if (this.notifyEnabled) {
      void resyncPushIfStale({ seriesIds: this.notifySeriesIds, leadMinutes: this.notifyLead, timeZone: this.timeZone }).catch(() => undefined);
    }
    // Un solo reloj para toda la app: actualiza "ahora" al empezar cada minuto y se pausa con la pestaña oculta.
    this.stopClock = startClock(() => this.tick());
    document.addEventListener('visibilitychange', this.onVisibility);
    if (isLegacyLocation(window.location)) void newSiteIsLive().then((live) => (this.moveNotice = live));
  },
  beforeUnmount() {
    window.clearTimeout(this.flashTimer);
    this.stopClock?.();
    document.removeEventListener('visibilitychange', this.onVisibility);
  },
  methods: {
    ...mapActions(useScheduleStore, ['load', 'tick']),
    /** Vuelve a pedir todo lo abierto y busca una versión nueva de la app. */
    async refresh() {
      this.refreshing = true;
      this.refreshMessage = '';
      try {
        const r = await refreshEverything();
        this.refreshError = !!r.error;
        if (r.app === 'updating') this.refreshMessage = 'Hay una versión nueva de la app: se está instalando y se va a recargar sola.';
        else if (r.error) this.refreshMessage = `No se pudieron actualizar los datos: ${r.error}`;
        else if (r.app === 'offline') this.refreshMessage = 'Datos actualizados (sin conexión para buscar versiones nuevas de la app).';
        else this.refreshMessage = 'Todo al día: datos y app actualizados.';
      } finally {
        this.refreshing = false;
      }
    },
    async install() {
      this.menuOpen = false;
      await promptInstall();
    },
    closeChooser(message: string) {
      closeChooser();
      if (!message) return;
      this.flash = message;
      // Es una confirmación: se va sola al rato (también se puede cerrar).
      window.clearTimeout(this.flashTimer);
      this.flashTimer = window.setTimeout(() => (this.flash = ''), 8000);
    },
    back() {
      if (window.history.length > 1) this.$router.back();
      else void this.$router.push('/');
    },
    onVisibility() {
      if (document.visibilityState !== 'visible') return;
      this.tick();
      // Al volver a la app, refresca si la última descarga tiene más de 10 minutos.
      const last = this.fetchedAt ? Date.parse(this.fetchedAt) : 0;
      if (Date.now() - last > 10 * 60_000) void this.load();
    },
    isActive(item: NavItem): boolean {
      // Ficha de un piloto o equipo que no existe: ninguna pestaña.
      if (navState.notFound) return false;
      const path = this.$route.path;
      if (item.to === '/' ? path === '/' : path.startsWith(item.to)) return true;
      return item.match.some((m) => path.startsWith(m));
    },
  },
});
</script>

<style>
.shell {
  min-height: 100vh;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
}

.app-header {
  position: sticky;
  top: 0;
  z-index: 20;
  background: var(--bg-header);
  padding-top: var(--safe-top);
}

.app-header-inner {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  height: var(--header-h);
  padding: 0 calc(0.4rem + var(--safe-right)) 0 calc(0.6rem + var(--safe-left));
  max-width: 760px;
  margin: 0 auto;
}

.header-titles {
  min-width: 0;
  padding-left: 0.4rem;
}

.brand {
  font-weight: 900;
  font-style: italic;
  font-size: 1.25rem;
  letter-spacing: 0.02em;
}

.brand span {
  color: var(--accent);
  margin-left: 0.25rem;
}

.app-title {
  font-weight: 800;
  font-size: 1.1rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.app-title.big {
  font-size: 1.6rem;
}

.app-sub {
  font-size: 0.75rem;
  color: var(--text-dim);
}

.spin {
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.offline-banner {
  background: var(--changed-bg);
  color: var(--text);
  font-size: 0.85rem;
  padding: 0.5rem 1rem;
  text-align: center;
}

.move-banner {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  background: var(--changed-bg);
  color: var(--text);
  font-size: 0.9rem;
  padding: 0.55rem calc(0.6rem + var(--safe-right)) 0.55rem calc(1rem + var(--safe-left));
}

.move-banner .btn {
  flex: none;
}

.app-main {
  flex: 1;
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
  padding-bottom: calc(var(--nav-h) + var(--safe-bottom) + 0.5rem);
}

.bottom-nav {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 30;
  display: flex;
  justify-content: space-around;
  background: var(--bg-header);
  border-top: 1px solid var(--border);
  padding: 0 var(--safe-right) var(--safe-bottom) var(--safe-left);
}

.nav-item {
  flex: 1;
  max-width: 160px;
  height: var(--nav-h);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  font-size: 0.72rem;
  font-weight: 600;
  color: var(--text-dim);
  text-decoration: none;
}

.nav-item:hover {
  text-decoration: none;
}

.nav-item.active {
  color: var(--accent);
}

.live-btn {
  position: relative;
}

.live-btn.on {
  color: var(--live);
}

.live-dot-badge {
  position: absolute;
  top: 9px;
  right: 9px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--live);
  box-shadow: 0 0 0 2px var(--bg-header);
}

.menu-list {
  margin: 0;
}

.menu-row {
  width: 100%;
  background: transparent;
  border: none;
  text-align: left;
  font: inherit;
}

/* ── Tablet y escritorio ── (en el celular nada de esto aplica: los extras del riel quedan ocultos) */
.rail-only,
.home-title {
  display: none;
}

/* Tablet: la barra de abajo se alinea con la columna de contenido (760 px) en vez de estirarse. */
@media (min-width: 768px) {
  .bottom-nav {
    justify-content: center;
  }

  .nav-item {
    max-width: 152px;
  }
}

/*
 * Escritorio: la barra de abajo pasa a ser un riel lateral fijo a la izquierda (íconos con texto debajo;
 * desde 1280 px, ícono y texto en fila con la marca arriba). El encabezado y el contenido se corren a la derecha.
 */
@media (min-width: 1024px) {
  .shell {
    --content-w: 760px;
  }

  /* Vistas que aprovechan el ancho (dos columnas o grillas). El resto mantiene el ancho de lectura. */
  .shell:has(> .app-main > :is(.agenda-view, .search-view, .following-view, .event-view, .category-view, .driver-view, .team-view, .circuit-view)) {
    --content-w: 1200px;
  }

  .app-header,
  .offline-banner,
  .move-banner {
    margin-left: var(--rail-w);
  }

  .app-header-inner {
    max-width: var(--content-w);
    padding: 0 1rem 0 1.1rem;
  }

  /* Los accesos del encabezado (en vivo, exportar, menú) están en el riel. */
  .app-header .rail-dup {
    display: none;
  }

  .app-main {
    margin: 0 0 0 var(--rail-w);
    width: auto;
    max-width: none;
    padding-bottom: 1.5rem;
  }

  .shell .app-main > * {
    max-width: var(--content-w);
    margin-inline: auto;
  }

  .shell .page {
    padding-inline: 1.5rem;
  }

  .bottom-nav {
    top: 0;
    right: auto;
    width: var(--rail-w);
    flex-direction: column;
    justify-content: flex-start;
    align-items: stretch;
    gap: 0.15rem;
    padding: var(--safe-top) 0.5rem 1rem calc(0.5rem + var(--safe-left));
    border-top: none;
    border-right: 1px solid var(--border);
    overflow-y: auto;
  }

  .bottom-nav .rail-only {
    display: flex;
  }

  .nav-item {
    flex: none;
    max-width: none;
    height: auto;
    min-height: 60px;
    padding: 0.4rem 0.2rem;
    border: none;
    border-radius: 12px;
    background: transparent;
    font: inherit;
    font-size: 0.72rem;
    font-weight: 600;
    color: var(--text-dim);
    position: relative;
  }

  .nav-item:hover {
    background: var(--bg-elev);
    color: var(--text);
  }

  .nav-item.active,
  .nav-item.rail-extra.router-link-active {
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 12%, transparent);
  }

  /* En vivo y Exportar tienen su propio ítem en el riel: Agenda no se marca a la vez. */
  .bottom-nav:has(.rail-extra.router-link-active) .nav-item.active:not(.rail-extra) {
    color: var(--text-dim);
    background: transparent;
  }

  .nav-item.live-btn.on {
    color: var(--live);
  }

  .nav-item .live-dot-badge {
    top: 8px;
    right: calc(50% - 16px);
  }

  .rail-brand {
    align-items: center;
    justify-content: center;
    height: var(--header-h);
    flex: none;
    margin-bottom: 0.25rem;
    color: var(--text);
    font-weight: 900;
    font-style: italic;
    text-decoration: none;
  }

  .rail-brand:hover {
    text-decoration: none;
  }

  .rail-brand span span {
    color: var(--accent);
  }

  .rail-brand-full {
    display: none;
    font-size: 1.2rem;
    letter-spacing: 0.02em;
  }

  .rail-brand-full span {
    margin-left: 0.25rem;
  }

  .rail-brand-mono {
    font-size: 1.3rem;
  }

  .rail-sep {
    flex: none;
    height: 1px;
    margin: 0.5rem 0.6rem;
    background: var(--border);
  }
}

@media (min-width: 1280px) {
  .nav-item {
    flex-direction: row;
    justify-content: flex-start;
    gap: 0.85rem;
    min-height: 48px;
    padding: 0 0.9rem;
    font-size: 0.95rem;
  }

  .nav-item .live-dot-badge {
    top: 12px;
    right: auto;
    left: 30px;
  }

  .rail-brand {
    justify-content: flex-start;
    padding-left: 0.9rem;
  }

  .rail-brand-full {
    display: inline;
  }

  .rail-brand-mono {
    display: none;
  }

  /* La marca ya está en el riel: el encabezado de la portada muestra "Agenda". */
  .app-header .brand {
    display: none;
  }

  .app-header .home-title {
    display: block;
  }
}
</style>

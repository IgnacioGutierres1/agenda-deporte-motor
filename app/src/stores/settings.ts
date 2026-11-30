import { defineStore } from 'pinia';
import { AR_TZ } from '@dm/shared';

export interface RepoRef {
  owner: string;
  repo: string;
}

/** "owner/repo" -> { owner, repo } (o null si no tiene ese formato). */
export function parseRepo(value: string | undefined | null): RepoRef | null {
  const m = (value ?? '').trim().match(/^([\w.-]+)\/([\w.-]+)$/);
  return m ? { owner: m[1]!, repo: m[2]! } : null;
}

export type ThemeChoice = 'dark' | 'light' | 'system';

/** Cómo se ordena la Agenda: todas las sesiones por hora, o una tarjeta por evento (las seguidas primero). */
export type AgendaLayout = 'hora' | 'evento';

/** Piloto seguido: se guarda con sus categorías para armar la agenda sin descargar el índice de pilotos. */
export interface FollowedDriver {
  id: string;
  name: string;
  seriesIds: string[];
}

/** Equipo seguido: igual que un piloto, con sus categorías (las de sus tablas, inscripciones y pilotos). */
export type FollowedTeam = FollowedDriver;

/**
 * Lista actualizada con el índice publicado (nombre y categorías), o null si no cambió nada.
 * Lo que no figura en el índice se conserva tal cual (puede volver la temporada siguiente).
 */
function syncRefs<T extends FollowedDriver>(list: T[], lookup: (id: string) => FollowedDriver | undefined): FollowedDriver[] | null {
  let changed = false;
  const next = list.map((d): FollowedDriver => {
    const fresh = lookup(d.id);
    if (!fresh) return d;
    if (fresh.name === d.name && fresh.seriesIds.join() === d.seriesIds.join()) return d;
    changed = true;
    return { id: d.id, name: fresh.name, seriesIds: [...fresh.seriesIds] };
  });
  return changed ? next : null;
}

/** De qué categorías avisar: de todas las que se siguen, o solo de algunas de ellas (notifyChosen). */
export type NotifyMode = 'seguidas' | 'elegidas';

/** Calendario de Google elegido como destino de la carga directa (se guarda id y nombre para mostrarlo). */
export interface GcalCalendarRef {
  id: string;
  name: string;
}

/** Campos de useSettingsStore que se guardan en localStorage (main.ts). */
export const PERSISTED_SETTINGS = [
  'timeZone',
  'hiddenSeries',
  'followedSeries',
  'followedDrivers',
  'followedTeams',
  'notifyEnabled',
  'notifyLead',
  'notifyMode',
  'notifyChosen',
  'notifyAsked',
  'onboarded',
  'theme',
  'themeChosen',
  'showWeather',
  'agendaLayout',
  'agendaOnlyFollowed',
  'googleClientId',
  'gcalCalendar',
  'githubRepo',
  'githubToken',
];

/**
 * Ajusta lo guardado por versiones anteriores antes de restaurarlo.
 * Tema: antes el predeterminado era "Oscuro" y se guardaba siempre (el snapshot incluye todos los campos), así que un
 * "dark" sin themeChosen no distingue "lo eligió" de "nunca tocó el tema". Quien ya usaba la app la conoce oscura:
 * se le conserva así (no cambia de golpe a claro si el sistema está en claro). "Según el sistema" es el predeterminado
 * solo para instalaciones nuevas. Lo guardado se marca como elegido para no volver a migrarlo.
 * Clima: lo guardado por versiones anteriores no trae `showWeather`; no hace falta migrarlo, porque al restaurar
 * solo se aplican los campos guardados y el resto queda con su valor predeterminado (clima activado).
 */
export function migrateSettings(saved: Record<string, unknown>): Record<string, unknown> {
  if ('themeChosen' in saved || !('theme' in saved)) return saved;
  return { ...saved, themeChosen: saved.theme !== 'system' };
}

/** Preferencias de este dispositivo (se guardan en localStorage desde main.ts). */
export const useSettingsStore = defineStore('settings', {
  state: () => ({
    /** Zona en la que se muestran los horarios. */
    timeZone: AR_TZ as string,
    /** Series ocultas en este dispositivo (filtro de la grilla). */
    hiddenSeries: [] as string[],
    /** Categorías que sigue el usuario (aparecen primero en la agenda y en Siguiendo), en orden. */
    followedSeries: [] as string[],
    /** Pilotos que sigue el usuario, en orden. */
    followedDrivers: [] as FollowedDriver[],
    /** Equipos que sigue el usuario, en orden. */
    followedTeams: [] as FollowedTeam[],
    /** Avisos push activados en este dispositivo. */
    notifyEnabled: false,
    /** Minutos de anticipación de los avisos. */
    notifyLead: 30,
    /** De qué avisar: de todo lo que se sigue o solo de algunas categorías (notifyChosen). */
    notifyMode: 'seguidas' as NotifyMode,
    /** Con notifyMode 'elegidas': categorías de las que se avisa (solo cuentan las que se siguen). */
    notifyChosen: [] as string[],
    /** Ya se ofreció activar los avisos (en la bienvenida o al seguir la primera categoría): no se vuelve a ofrecer. */
    notifyAsked: false,
    /** Ya se mostró la bienvenida "Elegí qué seguís" (se completó o se salteó). */
    onboarded: false,
    /** Tema visual: por defecto el del sistema (prefers-color-scheme); oscuro o claro si el usuario lo eligió. */
    theme: 'system' as ThemeChoice,
    /** true cuando el usuario eligió el tema a mano (ver migrateSettings). */
    themeChosen: false,
    /**
     * Mostrar el clima y la temperatura de pista estimada (Open-Meteo) en eventos, sesiones y circuitos.
     * Apagado, la app no le pide nada a Open-Meteo.
     */
    showWeather: true,
    /** Orden de la Agenda: por hora (todas las sesiones en orden) o por evento. */
    agendaLayout: 'hora' as AgendaLayout,
    /** Agenda y calendario: solo las categorías seguidas (y las de los pilotos y equipos seguidos). */
    agendaOnlyFollowed: false,
    /** Client ID OAuth de Google; vacío = el de VITE_GOOGLE_CLIENT_ID. */
    googleClientId: '',
    /** Calendario de Google donde se cargan las sesiones; null = todavía no se eligió (se pregunta al cargar). */
    gcalCalendar: null as GcalCalendarRef | null,
    /** "owner/repo"; vacío = VITE_GITHUB_REPO. */
    githubRepo: '',
    /** Token de GitHub de grano fino (solo para el dueño del repo). Solo vive en este dispositivo. */
    githubToken: '',
  }),
  getters: {
    effectiveClientId(state): string {
      return state.googleClientId.trim() || (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '');
    },
    effectiveRepo(state): string {
      return state.githubRepo.trim() || (import.meta.env.VITE_GITHUB_REPO ?? '');
    },
    repoRef(): RepoRef | null {
      return parseRepo(this.effectiveRepo);
    },
    /**
     * Todas las categorías de interés: las seguidas y las de los pilotos y equipos seguidos (en ese orden).
     * Son las que van primero en la Agenda, En vivo y "Para ti".
     */
    followedSeriesIds(state): string[] {
      return [
        ...new Set([
          ...state.followedSeries,
          ...state.followedDrivers.flatMap((d) => d.seriesIds),
          ...state.followedTeams.flatMap((t) => t.seriesIds),
        ]),
      ];
    },
    /**
     * Categorías de las que se avisa (se mandan así al Worker), ordenadas: las de interés o, si se eligieron solo
     * algunas, las elegidas que se siguen todavía (dejar de seguir una también deja de avisarla).
     */
    notifySeriesIds(state): string[] {
      const all = this.followedSeriesIds;
      const ids = state.notifyMode === 'elegidas' ? all.filter((id) => state.notifyChosen.includes(id)) : all;
      return [...ids].sort();
    },
    canWriteRepo(state): boolean {
      return state.githubToken.trim() !== '' && parseRepo(this.effectiveRepo) !== null;
    },
  },
  actions: {
    /** Tema elegido a mano desde Ajustes (se respeta aunque cambie el predeterminado). */
    setTheme(theme: ThemeChoice) {
      this.theme = theme;
      this.themeChosen = true;
    },
    setShowWeather(on: boolean) {
      this.showWeather = on;
    },
    setAgendaLayout(layout: AgendaLayout) {
      this.agendaLayout = layout;
    },
    setAgendaOnlyFollowed(on: boolean) {
      this.agendaOnlyFollowed = on;
    },
    /** Elige (o, con null, olvida) el calendario de Google de destino. */
    setGcalCalendar(calendar: GcalCalendarRef | null) {
      this.gcalCalendar = calendar ? { id: calendar.id, name: calendar.name } : null;
    },
    isFollowed(seriesId: string): boolean {
      return this.followedSeries.includes(seriesId);
    },
    toggleFollow(seriesId: string) {
      this.followedSeries = this.isFollowed(seriesId)
        ? this.followedSeries.filter((id) => id !== seriesId)
        : [...this.followedSeries, seriesId];
    },
    /**
     * Sigue exactamente estas categorías (elegidas de una vez, p. ej. en la bienvenida): las que ya se seguían
     * conservan su orden y las nuevas van al final, en el orden dado.
     */
    setFollowedSeries(ids: string[]) {
      const wanted = new Set(ids);
      const kept = this.followedSeries.filter((id) => wanted.has(id));
      const added = [...wanted].filter((id) => !kept.includes(id));
      this.followedSeries = [...kept, ...added];
    },
    /** Avisos: de todo lo que se sigue, o solo de `chosen`. */
    setNotifyScope(mode: NotifyMode, chosen?: string[]) {
      this.notifyMode = mode;
      if (chosen) this.notifyChosen = [...new Set(chosen)];
    },
    isDriverFollowed(driverId: string): boolean {
      return this.followedDrivers.some((d) => d.id === driverId);
    },
    toggleFollowDriver(driver: FollowedDriver) {
      this.followedDrivers = this.isDriverFollowed(driver.id)
        ? this.followedDrivers.filter((d) => d.id !== driver.id)
        : [...this.followedDrivers, { id: driver.id, name: driver.name, seriesIds: [...driver.seriesIds] }];
    },
    /** Actualiza nombre y categorías de los pilotos seguidos con el índice publicado. */
    syncFollowedDrivers(lookup: (id: string) => FollowedDriver | undefined) {
      const next = syncRefs(this.followedDrivers, lookup);
      if (next) this.followedDrivers = next;
    },
    isTeamFollowed(teamId: string): boolean {
      return this.followedTeams.some((t) => t.id === teamId);
    },
    toggleFollowTeam(team: FollowedTeam) {
      this.followedTeams = this.isTeamFollowed(team.id)
        ? this.followedTeams.filter((t) => t.id !== team.id)
        : [...this.followedTeams, { id: team.id, name: team.name, seriesIds: [...team.seriesIds] }];
    },
    /** Actualiza nombre y categorías de los equipos seguidos con el índice de equipos. */
    syncFollowedTeams(lookup: (id: string) => FollowedTeam | undefined) {
      const next = syncRefs(this.followedTeams, lookup);
      if (next) this.followedTeams = next;
    },
    isHidden(seriesId: string): boolean {
      return this.hiddenSeries.includes(seriesId);
    },
    setSeriesVisible(seriesId: string, visible: boolean) {
      const set = new Set(this.hiddenSeries);
      if (visible) set.delete(seriesId);
      else set.add(seriesId);
      this.hiddenSeries = [...set];
    },
    setManyVisible(seriesIds: string[], visible: boolean) {
      const set = new Set(this.hiddenSeries);
      for (const id of seriesIds) {
        if (visible) set.delete(id);
        else set.add(id);
      }
      this.hiddenSeries = [...set];
    },
    showAll() {
      this.hiddenSeries = [];
    },
  },
});

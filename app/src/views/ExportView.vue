<template>
  <div class="page export-view">
    <DataState />

    <template v-if="hasData">
      <!--
        Lo recomendado, primero: la suscripción se actualiza sola cuando cambia un horario. Exportar (más abajo) es una
        copia de las sesiones elegidas, que no se entera de los cambios.
      -->
      <section class="card subscribe-card" data-test="subscribe-card">
        <div class="subscribe-head">
          <h2 class="subscribe-title grow">Suscribite al calendario</h2>
          <span class="badge badge-ok">Recomendado</span>
        </div>
        <p class="small subscribe-intro">
          Las sesiones aparecen en el calendario del celular o en Google Calendar y se actualizan solas si cambia un
          horario: no hay que volver a exportar. Trae los próximos 60 días.
        </p>
        <a :href="webcal" class="btn btn-primary btn-block" data-test="subscribe-all">
          <AppIcon name="calendar" :size="18" /> Suscribirme a todas las categorías
        </a>
        <RouterLink to="/ajustes" class="btn btn-block btn-ghost btn-small">Cómo agregarlo en Google Calendar</RouterLink>
      </section>

      <!-- Un calendario por categoría (data/feeds/{seriesId}.ics): acá, los de las categorías seguidas. -->
      <section class="card flush series-feeds" data-test="series-feeds">
        <h2 class="card-title">O solo las categorías que te interesan</h2>
        <p class="card-foot small series-feeds-intro">
          <template v-if="followedFeeds.length">Un calendario para cada una de las que seguís:</template>
          <template v-else>Todavía no seguís ninguna: tocá ★ en una categoría y aparece acá.</template>
        </p>
        <ul v-if="followedFeeds.length" class="list-card inset">
          <li v-for="s in followedFeeds" :key="s.id" class="list-row">
            <span class="chip" :style="{ background: seriesColorOf(s) }" />
            <span class="grow">{{ s.name }}</span>
            <CalendarSubscribe :series="s" compact />
          </li>
        </ul>
        <p class="card-foot small dim series-feeds-foot">
          El calendario de cualquier otra categoría está en su página:
          <RouterLink to="/categorias">Categorías</RouterLink> → la categoría → «Suscribirme al calendario de esta categoría».
        </p>
      </section>

      <!-- Exportar una selección: una copia (archivo .ics o carga en Google Calendar) de lo que todavía no se corrió. -->
      <section class="export-pick" data-test="export-pick">
        <h2 class="export-pick-title">Exportar sesiones sueltas</h2>
        <p class="small dim export-pick-intro">
          Una copia de las sesiones que elijas: si después cambia un horario, hay que volver a exportarlas.
        </p>
        <PeriodPicker />

        <template v-if="exportableItems.length">
          <div class="row export-head">
            <span class="grow small dim" data-test="export-count">
              {{ exportItems.length }} de {{ exportableItems.length }} sesiones elegidas
            </span>
            <button type="button" class="btn btn-small btn-ghost" @click="setAllExcluded(false)">Todas</button>
            <button type="button" class="btn btn-small btn-ghost" @click="setAllExcluded(true)">Ninguna</button>
          </div>
          <p v-if="pastCount" class="small dim export-past" data-test="export-past">{{ pastText }}</p>
        </template>
        <div v-else class="card empty export-empty" data-test="export-empty">
          <p>{{ emptyText }}</p>
          <button v-if="preset === 'esta-semana'" type="button" class="btn btn-small" @click="setPreset('esta-y-la-proxima')">
            Ver también la próxima semana
          </button>
        </div>

        <div v-for="day in exportDays" :key="day.date" class="export-day">
          <div class="section-title">{{ day.label }}</div>
          <label v-for="item in day.items" :key="item.session.id" class="check export-item">
            <input
              type="checkbox"
              :aria-label="`Exportar ${item.series.shortName || item.series.name} · ${item.session.name}, ${day.label} ${time(item.session.startUtc)}`"
              :checked="!excludedIds.includes(item.session.id)"
              @change="setExcluded(item.session.id, !($event.target as HTMLInputElement).checked)"
            />
            <span class="export-time">{{ time(item.session.startUtc) }}</span>
            <span class="chip" :style="{ background: color(item) }" />
            <span class="grow">
              <strong>{{ item.series.shortName || item.series.name }}</strong> · {{ item.session.name }}
              <span class="dim small">({{ item.event?.circuit }})</span>
            </span>
          </label>
        </div>

        <!-- Fijo abajo mientras se ve la lista: para exportar no hace falta bajar hasta el final. -->
        <div v-if="exportableItems.length" class="export-bar" data-test="export-bar">
          <!-- Avance, junto al botón que se tocó: la carga tarda y, sin esto, parece que no pasó nada. -->
          <p v-if="busy" class="notice gcal-progress" role="status" data-test="gcal-progress">
            <strong>{{ progress || 'Conectando con Google…' }}</strong>
            <span v-if="writing" class="small gcal-progress-hint">
              Dejá la app abierta hasta que termine: si la cerrás o cambiás de app, la carga se corta.
            </span>
          </p>
          <p v-else-if="note" class="small export-note" :class="{ 'err-text': noteError }" role="status" data-test="export-note">
            {{ note }}
            <button v-if="gcalLog.length || audit" type="button" class="export-note-link" @click="showDetail">Ver detalle</button>
          </p>
          <button
            type="button"
            class="btn btn-primary btn-block"
            :disabled="!exportItems.length || busy"
            data-test="export-open"
            @click="optionsOpen = true"
          >
            <AppIcon name="share" :size="18" /> {{ exportLabel }}
          </button>
        </div>
      </section>

      <!-- Las formas de exportar lo elegido. -->
      <BottomSheet :open="optionsOpen" :title="exportLabel" @close="optionsOpen = false">
        <ul class="list-card export-options" data-test="export-options">
          <li v-if="effectiveClientId">
            <button type="button" class="list-row export-option" @click="choose('google')">
              <AppIcon name="calendar" :size="20" class="export-option-icon" />
              <span class="grow">
                <strong class="export-option-name">Cargar en Google Calendar</strong>
                <span class="small dim">Directo en tu calendario, en hora argentina y con aviso 30 minutos antes.</span>
              </span>
            </button>
          </li>
          <li>
            <button type="button" class="list-row export-option" @click="choose('download')">
              <AppIcon name="download" :size="20" class="export-option-icon" />
              <span class="grow">
                <strong class="export-option-name">Descargar archivo .ics</strong>
                <span class="small dim">Para importarlo en el calendario que uses.</span>
              </span>
            </button>
          </li>
          <li v-if="shareSupported">
            <button type="button" class="list-row export-option" @click="choose('share')">
              <AppIcon name="share" :size="20" class="export-option-icon" />
              <span class="grow">
                <strong class="export-option-name">Compartir archivo .ics</strong>
                <span class="small dim">Por WhatsApp, mail u otra app.</span>
              </span>
            </button>
          </li>
        </ul>
        <div v-if="effectiveClientId" class="gcal-tools">
          <!-- Calendario de destino: se elige de la lista de la cuenta la primera vez y se puede cambiar. -->
          <p class="small gcal-target" data-test="gcal-target">
            <template v-if="gcalCalendar">
              <span class="grow">Se carga en tu calendario <strong>{{ gcalCalendar.name }}</strong>.</span>
              <button type="button" class="btn btn-small btn-ghost" :disabled="busy" data-test="gcal-change" @click="changeCalendar">Cambiar</button>
            </template>
            <span v-else class="dim">La primera vez elegís en cuál de tus calendarios de Google se cargan.</span>
          </p>
          <button type="button" class="btn btn-small btn-ghost gcal-audit" :disabled="busy" @click="choose('audit')">
            Solo auditar el calendario
          </button>
        </div>
        <p class="small dim export-options-foot">Los horarios del .ics van en UTC: tu calendario los muestra en tu hora.</p>
      </BottomSheet>

      <!-- Elegir el calendario de destino entre los de la cuenta en los que se puede escribir. -->
      <BottomSheet :open="pickerOpen" title="¿En qué calendario?" @close="pick(null)">
        <p class="small dim picker-intro">
          Elegí dónde cargar las sesiones. La app solo modifica y borra los eventos que creó ella; lo demás de tu
          calendario no se toca.
        </p>
        <ul class="list-card" data-test="gcal-picker">
          <li v-for="c in pickerCalendars" :key="c.id">
            <button type="button" class="list-row picker-row" @click="pick(c)">
              <span class="chip" :style="{ background: c.color || 'var(--accent)' }" />
              <span class="grow">
                {{ c.name }}
                <span v-if="c.suggested" class="badge badge-ok">sugerido</span>
                <span v-else-if="c.primary" class="badge badge-dim">principal</span>
              </span>
              <AppIcon v-if="gcalCalendar && gcalCalendar.id === c.id" name="check" :size="18" />
            </button>
          </li>
        </ul>
      </BottomSheet>

      <!-- Detalle de la carga, debajo de la lista (la barra fija muestra el resumen y lleva hasta acá). -->
      <section v-if="gcalLog.length || audit" ref="gcalSection" class="gcal-section" data-test="gcal-section">
        <h2 class="section-title">Google Calendar</h2>
        <div v-if="gcalLog.length" class="notice" :class="gcalError ? 'notice-error' : ''" data-test="gcal-log">
          <div v-for="(line, i) in gcalLog" :key="i">{{ line }}</div>
        </div>

        <template v-if="audit">
          <h2 class="section-title">Auditoría post-carga</h2>
          <p class="small">
            En la grilla: <strong>{{ audit.counts.expected }}</strong> · En el calendario:
            <strong>{{ audit.counts.found }}</strong> ·
            <span class="ok-text">{{ audit.counts.OK }} OK</span> ·
            <span class="err-text">{{ audit.counts.ERROR }} ERROR</span> ·
            <span class="err-text">{{ audit.counts.DESFASADO }} DESFASADO</span> ·
            <span class="warn-text">{{ audit.counts.FALTANTE }} FALTANTE</span>
          </p>
          <div class="table-wrap">
            <table class="data audit-table">
              <thead>
                <tr>
                  <th>Categoría y Sesión</th>
                  <th>Horario Oficial (ARG)</th>
                  <th>Horario en Calendar</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in audit.rows" :key="row.expected.sessionId">
                  <td class="wrap-cell">{{ row.expected.label }}</td>
                  <td>{{ range(row.expected.startUtc, row.expected.endUtc) }}</td>
                  <td>{{ actualRange(row) }}</td>
                  <td class="wrap-cell">
                    <span class="badge" :class="statusClass(row.status)">{{ row.status }}</span>
                    <div v-if="row.issues.length && row.status !== 'OK'" class="small dim">{{ row.issues.join(' · ') }}</div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="stack gcal-fix">
            <button v-if="fixCount" type="button" class="btn btn-primary btn-block" :disabled="busy" @click="fixAll">
              Corregir automáticamente ({{ fixCount }})
            </button>
            <p v-else class="notice notice-ok">Todo coincide con la agenda.</p>
            <div v-if="audit.extras.length" class="card">
              <strong>Eventos sobrantes creados por la app ({{ audit.extras.length }})</strong>
              <p class="small dim">Están en el calendario pero ya no figuran en la agenda para esta selección.</p>
              <ul class="small extras">
                <li v-for="e in audit.extras" :key="e.id">{{ e.summary || e.id }} — {{ extraTime(e) }}</li>
              </ul>
              <button type="button" class="btn btn-danger btn-block" :disabled="busy" @click="removeExtras">
                Borrar sobrantes…
              </button>
            </div>
          </div>
        </template>
      </section>
    </template>
  </div>
</template>

<script lang="ts">
import { defineComponent } from 'vue';
import { mapActions, mapState } from 'pinia';
import { AR_TZ, ICS_FILENAME, buildIcs, formatTime, type IcsEventInput, type Series } from '@dm/shared';
import AppIcon from '../components/AppIcon.vue';
import BottomSheet from '../components/BottomSheet.vue';
import CalendarSubscribe from '../components/CalendarSubscribe.vue';
import DataState from '../components/DataState.vue';
import PeriodPicker from '../components/PeriodPicker.vue';
import { useScheduleStore } from '../stores/schedule.ts';
import { useSettingsStore } from '../stores/settings.ts';
import { groupByDay, seriesColor, type GridDay, type GridItem } from '../lib/grid.ts';
import { formatDateTime } from '../lib/format.ts';
import { webcalUrl } from '../lib/data.ts';
import { canShareFile, downloadIcs, icsFile, shareIcs } from '../lib/download.ts';
import { toExpectedEvent, type ExpectedEvent } from '../gcal/mapping.ts';
import { eventInstant, planFixes, type CalendarAuditResult, type CalendarAuditRow, type CalendarAuditStatus, type CalendarEvent } from '../gcal/audit.ts';
import { CalendarApi, GcalError, sortCalendars, type CalendarChoice } from '../gcal/api.ts';
import { getAccessToken, preloadGis } from '../gcal/gis.ts';
import { applyFixes, auditCalendarRemote, deleteExtras, uploadEvents } from '../gcal/sync.ts';

export default defineComponent({
  name: 'ExportView',
  components: { AppIcon, BottomSheet, CalendarSubscribe, DataState, PeriodPicker },
  data() {
    return {
      /** Resultado de lo último que se hizo (archivo o Google), en la barra fija junto al botón. */
      note: '',
      noteError: false,
      /** Hoja con las formas de exportar. */
      optionsOpen: false,
      shareSupported: false,
      busy: false,
      gcalLog: [] as string[],
      gcalError: false,
      progress: '',
      /** Se están escribiendo eventos en el calendario (para avisar que no se salga de la app). */
      writing: false,
      audit: null as CalendarAuditResult | null,
      /** Calendario cuya existencia y permiso ya se comprobaron en esta sesión (para no preguntarlo en cada toque). */
      verifiedCalendarId: '',
      pickerOpen: false,
      pickerCalendars: [] as CalendarChoice[],
      /** Resuelve la elección en curso (null = se cerró la lista sin elegir). */
      pickerResolve: null as ((choice: CalendarChoice | null) => void) | null,
    };
  },
  computed: {
    ...mapState(useScheduleStore, [
      'items',
      'exportableItems',
      'exportItems',
      'excludedIds',
      'hasData',
      'now',
      'period',
      'preset',
      'seriesById',
    ]),
    ...mapState(useSettingsStore, ['timeZone', 'effectiveClientId', 'followedSeries', 'gcalCalendar']),
    /** Lo que todavía no se corrió, por día (lo ya terminado no se ofrece). */
    exportDays(): GridDay[] {
      return groupByDay(this.exportableItems, this.timeZone);
    },
    /** Sesiones del período que ya terminaron. */
    pastCount(): number {
      return this.items.length - this.exportableItems.length;
    },
    pastText(): string {
      return this.pastCount === 1
        ? 'Ya se corrió 1 sesión de este período: no se exporta.'
        : `Ya se corrieron ${this.pastCount} sesiones de este período: no se exportan.`;
    },
    emptyText(): string {
      if (!this.items.length) return 'No hay sesiones con horario en este período.';
      return this.items.length === 1
        ? 'La sesión de este período ya se corrió.'
        : `Las ${this.items.length} sesiones de este período ya se corrieron.`;
    },
    exportLabel(): string {
      const n = this.exportItems.length;
      if (!n) return 'Elegí al menos una sesión';
      return n === 1 ? 'Exportar 1 sesión' : `Exportar ${n} sesiones`;
    },
    /** Id del calendario de destino elegido ("" = todavía ninguno). */
    calendarId(): string {
      return this.gcalCalendar?.id ?? '';
    },
    /** Categorías seguidas que tienen calendario propio (las deshabilitadas no se publican), en el orden en que se siguieron. */
    followedFeeds(): Series[] {
      return this.followedSeries
        .map((id) => this.seriesById.get(id))
        .filter((s): s is Series => !!s && s.enabled);
    },
    expected(): ExpectedEvent[] {
      return this.exportItems.map((i) => toExpectedEvent(i));
    },
    webcal(): string {
      return webcalUrl('feeds/deporte-motor.ics');
    },
    fixCount(): number {
      return this.audit ? planFixes(this.audit).length : 0;
    },
  },
  watch: {
    // Si cambia la selección, la auditoría anterior deja de ser válida.
    exportItems() {
      this.audit = null;
    },
  },
  mounted() {
    this.shareSupported = canShareFile(icsFile('', ICS_FILENAME));
    if (this.effectiveClientId && navigator.onLine) preloadGis();
  },
  methods: {
    ...mapActions(useScheduleStore, ['setExcluded', 'setAllExcluded', 'setPreset']),
    ...mapActions(useSettingsStore, ['setGcalCalendar']),
    color(item: GridItem): string {
      return seriesColor(item.series);
    },
    seriesColorOf(series: Series): string {
      return seriesColor(series);
    },
    time(iso: string): string {
      return formatTime(iso, this.timeZone);
    },
    range(start: string, end: string): string {
      return `${formatDateTime(start, AR_TZ)}–${formatTime(end, AR_TZ)}`;
    },
    actualRange(row: CalendarAuditRow): string {
      if (!row.actual) return '—';
      const s = eventInstant(row.actual.start);
      const e = eventInstant(row.actual.end);
      if (!s) return '—';
      return e ? `${formatDateTime(s, AR_TZ)}–${formatTime(e, AR_TZ)}` : formatDateTime(s, AR_TZ);
    },
    extraTime(e: CalendarEvent): string {
      const s = eventInstant(e.start);
      return s ? formatDateTime(s, AR_TZ) : '';
    },
    statusClass(s: CalendarAuditStatus): string {
      return { OK: 'badge-ok', ERROR: 'badge-error', DESFASADO: 'badge-error', FALTANTE: 'badge-warn' }[s];
    },
    icsContent(): string {
      const events: IcsEventInput[] = this.exportItems.map((i) => ({
        id: i.session.id,
        startUtc: i.session.startUtc,
        endUtc: i.session.endUtc,
        seriesName: i.series.name,
        circuit: i.event?.circuit ?? '',
        country: i.event?.country ?? '',
        sessionName: i.session.name,
        broadcast: i.session.broadcast,
        broadcastIsDefault: i.session.broadcastIsDefault,
        sourceUrl: i.session.source.url,
        fromImage: i.session.source.kind === 'image',
      }));
      return buildIcs(events, { calendarName: 'Deporte Motor' });
    },
    /** Una opción de la hoja: se cierra la hoja y se hace (en el mismo toque, que compartir lo necesita). */
    choose(action: 'google' | 'download' | 'share' | 'audit') {
      this.optionsOpen = false;
      if (action === 'google') return this.loadToGoogle();
      if (action === 'audit') return this.auditOnly();
      if (action === 'share') return this.share();
      return this.download();
    },
    setNote(text: string, isError = false) {
      this.note = text;
      this.noteError = isError;
    },
    /** "Ver detalle": baja hasta el resultado completo de la carga. */
    showDetail() {
      (this.$refs.gcalSection as HTMLElement | undefined)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    },
    download() {
      const mode = downloadIcs(this.icsContent(), ICS_FILENAME);
      this.setNote(
        mode === 'ios'
          ? 'En iPhone se abre el archivo: tocá "Agregar todo" para sumarlo al Calendario. Si no aparece, usá "Compartir archivo .ics".'
          : `Se descargó ${ICS_FILENAME}. Abrilo para importarlo en tu calendario.`,
      );
    },
    async share() {
      const ok = await shareIcs(this.icsContent(), ICS_FILENAME);
      this.setNote(ok ? '' : 'No se pudo compartir el archivo. Probá con "Descargar archivo .ics".', !ok);
    },
    log(line: string, isError = false) {
      this.gcalLog.push(line);
      if (isError) this.gcalError = true;
    },
    /**
     * Inicia sesión y deja definido el calendario de destino. Si no hay uno elegido (o `pick` pide cambiarlo, o el
     * elegido ya no está en la cuenta), muestra la lista para elegir. Sin elección no se sigue.
     */
    async connect(pick = false): Promise<CalendarApi> {
      const token = await getAccessToken(this.effectiveClientId);
      const api = new CalendarApi(token);
      const current = this.gcalCalendar;
      if (current && !pick && this.verifiedCalendarId !== current.id) {
        this.progress = 'Comprobando el calendario…';
        if (await api.canWrite(current.id)) {
          this.verifiedCalendarId = current.id;
        } else {
          this.log(`El calendario "${current.name}" ya no está en tu cuenta o no tenés permiso para escribir en él. Elegí otro.`);
          this.setGcalCalendar(null);
        }
      }
      if (pick || !this.gcalCalendar) {
        await this.chooseCalendar(api);
        // Se cerró la lista sin elegir: si no hay destino no se puede seguir (al cambiar, queda el que estaba).
        if (!this.gcalCalendar) throw new GcalError('No se eligió ningún calendario: no se cargó nada.');
      }
      return api;
    },
    /** Muestra los calendarios en los que se puede escribir y espera la elección. */
    async chooseCalendar(api: CalendarApi): Promise<CalendarChoice | null> {
      this.progress = 'Buscando tus calendarios…';
      const calendars = sortCalendars(await api.listWritableCalendars());
      this.progress = 'Elegí el calendario de la lista…';
      if (!calendars.length) throw new GcalError('Tu cuenta de Google no tiene calendarios en los que se pueda escribir.');
      const chosen = await new Promise<CalendarChoice | null>((resolve) => {
        this.pickerCalendars = calendars;
        this.pickerResolve = resolve;
        this.pickerOpen = true;
      });
      this.progress = '';
      if (chosen) {
        this.setGcalCalendar({ id: chosen.id, name: chosen.name });
        this.verifiedCalendarId = chosen.id;
        this.audit = null;
        this.log(`Calendario elegido: "${chosen.name}".`);
      }
      return chosen;
    },
    /** Toque en un calendario de la lista (o cierre de la lista, con null). */
    pick(choice: CalendarChoice | null) {
      this.pickerOpen = false;
      const resolve = this.pickerResolve;
      this.pickerResolve = null;
      resolve?.(choice);
    },
    async run(task: (api: CalendarApi) => Promise<void>, pick = false) {
      if (this.busy) return;
      this.optionsOpen = false;
      this.busy = true;
      this.gcalLog = [];
      this.gcalError = false;
      this.progress = '';
      this.setNote('');
      try {
        const api = await this.connect(pick);
        await task(api);
      } catch (e) {
        this.log((e as Error).message, true);
      } finally {
        this.busy = false;
        this.progress = '';
        // Resumen en la barra fija (lo cargado y la auditoría son las dos últimas líneas); el detalle, debajo de la lista.
        this.setNote(this.gcalLog.slice(-2).join(' '), this.gcalError);
      }
    },
    /**
     * Escribe en el calendario con la pantalla encendida: en el celular, si la pantalla se apaga o se sale de la
     * app, el sistema la pausa y la carga queda a medias. Donde el navegador no lo permite, sigue sin eso.
     */
    async whileWriting<T>(task: () => Promise<T>): Promise<T> {
      this.writing = true;
      let lock: { release(): Promise<void> } | null = null;
      try {
        lock = (await navigator.wakeLock?.request('screen')) ?? null;
      } catch {
        lock = null;
      }
      try {
        return await task();
      } finally {
        this.writing = false;
        lock?.release().catch(() => undefined);
      }
    },
    /** "Cambiar": vuelve a mostrar la lista de calendarios. */
    changeCalendar() {
      return this.run(async () => undefined, true);
    },
    async doAudit(api: CalendarApi) {
      this.progress = 'Auditando el calendario…';
      const expected = this.expected;
      this.audit = await auditCalendarRemote(api, this.calendarId, expected, this.period, this.now);
      this.log(`Auditoría: ${this.audit.counts.OK} de ${expected.length} OK.`);
    },
    loadToGoogle() {
      return this.run(async (api) => {
        const expected = this.expected;
        this.progress = `Cargando 0 de ${expected.length}…`;
        const report = await this.whileWriting(() =>
          uploadEvents(api, this.calendarId, expected, (d, t) => {
            this.progress = `Cargando ${d} de ${t}…`;
          }),
        );
        this.log(`Cargados: ${report.inserted} nuevos, ${report.updated} actualizados.`);
        for (const f of report.failed) this.log(`No se pudo cargar ${f.expected.label}: ${f.error}`, true);
        if (report.failed.length) {
          this.log('Para reintentar, volvé a tocar «Exportar» → «Cargar en Google Calendar»: lo ya cargado no se duplica.', true);
        }
        await this.doAudit(api);
      });
    },
    auditOnly() {
      return this.run((api) => this.doAudit(api));
    },
    fixAll() {
      const audit = this.audit;
      if (!audit) return;
      return this.run(async (api) => {
        const r = await this.whileWriting(() =>
          applyFixes(api, this.calendarId, audit, (d, t) => {
            this.progress = `Corrigiendo ${d} de ${t}…`;
          }),
        );
        this.log(`Corregidos: ${r.fixed}.`);
        for (const f of r.failed) this.log(f, true);
        await this.doAudit(api);
      });
    },
    removeExtras() {
      const extras = this.audit?.extras ?? [];
      if (!extras.length) return;
      const ok = window.confirm(
        `¿Borrar ${extras.length} evento(s) del calendario "${this.gcalCalendar?.name ?? ''}"? Fueron creados por la app y ya no están en la agenda. No se puede deshacer.`,
      );
      if (!ok) return;
      return this.run(async (api) => {
        const r = await deleteExtras(api, this.calendarId, extras);
        this.log(`Borrados: ${r.deleted}.`);
        for (const f of r.failed) this.log(f, true);
        await this.doAudit(api);
      });
    },
  },
});
</script>

<style>
.export-head {
  margin-top: 0.5rem;
}

.export-item {
  gap: 0.5rem;
  border-bottom: 1px solid var(--border);
}

.export-time {
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  width: 3rem;
  flex: none;
}

.export-pick {
  margin-top: 1.5rem;
}

.export-pick .export-pick-title {
  margin: 0 0 0.2rem;
  font-size: 1.05rem;
}

.export-pick-intro {
  margin: 0 0 0.6rem;
}

.export-past {
  margin: 0.2rem 0 0;
}

.export-empty p {
  margin: 0 0 0.6rem;
}

/* Fija abajo (encima de la barra de navegación) mientras la lista está a la vista; al final, queda en su lugar. */
.export-bar {
  position: sticky;
  bottom: calc(var(--nav-h) + var(--safe-bottom));
  z-index: 5;
  margin-top: 0.5rem;
  padding: 0.5rem 0 0.6rem;
  background: var(--bg);
}

/* Degradé arriba: cuando la barra tapa la lista, los renglones se desvanecen en vez de cortarse en seco. */
.export-bar::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 100%;
  height: 1rem;
  background: linear-gradient(to bottom, transparent, var(--bg));
  pointer-events: none;
}

/* En escritorio la navegación es un riel a la izquierda: la barra va pegada al borde de abajo. */
@media (min-width: 1024px) {
  .export-bar {
    bottom: 0;
  }
}

.export-bar .gcal-progress,
.export-note {
  margin: 0 0 0.5rem;
}

.export-note-link {
  padding: 0;
  border: none;
  background: none;
  color: var(--link);
  font: inherit;
  font-weight: 600;
  text-decoration: underline;
}

.export-options {
  margin: 0 0 0.75rem;
  border: 1px solid var(--border);
}

.export-option {
  width: 100%;
  border: none;
  background: transparent;
  text-align: left;
  font: inherit;
}

.export-option-icon {
  flex: none;
  color: var(--accent);
}

.export-option .export-option-name {
  display: block;
}

.gcal-tools {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.3rem;
  margin-bottom: 0.5rem;
}

.gcal-tools .gcal-target {
  align-self: stretch;
}

.gcal-tools .gcal-audit {
  padding-left: 0;
}

.export-options-foot {
  margin: 0;
}

.gcal-target {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
}

.gcal-progress {
  margin: 0;
}

.gcal-progress-hint {
  display: block;
  margin-top: 0.2rem;
}

.picker-intro {
  margin: 0 0 0.6rem;
}

.picker-row {
  width: 100%;
  background: transparent;
  border: none;
  text-align: left;
  font: inherit;
  cursor: pointer;
}

.subscribe-card {
  margin-top: 0.25rem;
}

.subscribe-head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.3rem;
}

.subscribe-card .subscribe-title {
  margin: 0;
  font-size: 1.05rem;
}

.subscribe-intro {
  margin: 0 0 0.75rem;
}

.subscribe-card .btn + .btn {
  margin-top: 0.4rem;
}

.series-feeds .card-title {
  font-size: 1.05rem;
}

.series-feeds .series-feeds-intro {
  margin: 0;
  padding-top: 0;
}

.series-feeds .list-card {
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
}

.series-feeds .list-row {
  padding-right: 0.85rem;
}

.series-feeds .series-feeds-foot {
  margin: 0;
  padding-top: 0.6rem;
}

.ok-text {
  color: var(--ok);
}

.err-text {
  color: var(--error);
}

.warn-text {
  color: var(--warn);
}

.gcal-fix {
  margin-top: 0.75rem;
}

.extras {
  padding-left: 1.1rem;
}
</style>

/**
 * Carga en Google Calendar que no queda a medias: avance a la vista mientras carga, pedidos en simultáneo
 * (para que tarde menos) y reintentos ante errores pasajeros.
 * Caso real (2026-11-28): la carga de 52 sesiones tardaba ~1 minuto sin mostrar nada; en el celular se salió de
 * la app antes de que terminara y quedaron 45 de 52.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import type { ScheduleFile } from '@dm/shared';
import ExportView from '../src/views/ExportView.vue';
import { routes } from '../src/router.ts';
import { CalendarApi, GcalError, RETRY_DELAYS_MS, isTransient } from '../src/gcal/api.ts';
import { UPLOAD_CONCURRENCY, uploadEvents } from '../src/gcal/sync.ts';
import { toExpectedEvent, type ExpectedEvent } from '../src/gcal/mapping.ts';
import { useScheduleStore } from '../src/stores/schedule.ts';
import { useSettingsStore } from '../src/stores/settings.ts';
import { NOW, scheduleFixture, statusFixture } from './helpers.ts';

vi.mock('../src/gcal/gis.ts', () => ({
  getAccessToken: vi.fn(async () => 'token-de-prueba'),
  preloadGis: vi.fn(),
  forgetAccessToken: vi.fn(),
}));

const API = 'https://www.googleapis.com/calendar/v3';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const googleError = (status: number, reason: string) => json({ error: { message: `falló: ${reason}`, errors: [{ reason }] } }, status);

/** `count` eventos esperados distintos, a partir de una sesión de la grilla de prueba. */
function manyExpected(count: number): ExpectedEvent[] {
  const s: ScheduleFile = scheduleFixture();
  const session = s.sessions[0]!;
  const series = s.series.find((x) => x.id === session.seriesId)!;
  const event = s.events.find((x) => x.id === session.eventId);
  const base = toExpectedEvent({ session, event, series });
  return Array.from({ length: count }, (_, i) => ({ ...base, sessionId: `s${i}`, label: `Sesión ${i}`, body: { ...base.body, id: `dm${i}` } }));
}

describe('reintentos ante errores pasajeros de Google', () => {
  const [exp] = manyExpected(1);
  const setup = (responses: Array<() => Response | Promise<Response>>) => {
    const waits: number[] = [];
    let call = 0;
    const fetchFn = vi.fn<typeof fetch>(async () => responses[Math.min(call++, responses.length - 1)]!());
    const api = new CalendarApi('tok', fetchFn, async (ms) => {
      waits.push(ms);
    });
    return { api, fetchFn, waits };
  };

  it('distingue lo pasajero (límite de ritmo, 5xx) de lo definitivo (sin permiso, no existe)', () => {
    expect(isTransient(429)).toBe(true);
    expect(isTransient(503)).toBe(true);
    expect(isTransient(403, 'rateLimitExceeded')).toBe(true);
    expect(isTransient(403, 'userRateLimitExceeded')).toBe(true);
    expect(isTransient(403, 'forbidden')).toBe(false);
    expect(isTransient(403)).toBe(false);
    expect(isTransient(404)).toBe(false);
    expect(isTransient(409)).toBe(false);
  });

  it('límite de ritmo de Google: espera cada vez más y termina cargando el evento', async () => {
    const { api, fetchFn, waits } = setup([
      () => googleError(403, 'rateLimitExceeded'),
      () => googleError(429, 'rateLimitExceeded'),
      () => json({ id: exp!.body.id }),
    ]);
    await expect(api.upsertEvent('cal', exp!.body)).resolves.toBe('insertado');
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(waits).toHaveLength(2);
    expect(waits[0]).toBeGreaterThanOrEqual(RETRY_DELAYS_MS[0]!);
    expect(waits[1]).toBeGreaterThanOrEqual(RETRY_DELAYS_MS[1]!);
  });

  it('corte de red en medio de la carga: reintenta y sigue', async () => {
    const { api, fetchFn } = setup([
      () => Promise.reject(new TypeError('Failed to fetch')),
      () => json({ id: exp!.body.id }),
    ]);
    await expect(api.upsertEvent('cal', exp!.body)).resolves.toBe('insertado');
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('si no hay caso, se rinde después de los reintentos previstos y lo dice claro', async () => {
    const down = setup([() => googleError(503, 'backendError')]);
    await expect(down.api.upsertEvent('cal', exp!.body)).rejects.toMatchObject({ name: 'GcalError', status: 503 });
    expect(down.fetchFn).toHaveBeenCalledTimes(RETRY_DELAYS_MS.length + 1);

    const offline = setup([() => Promise.reject(new TypeError('Failed to fetch'))]);
    const err = await offline.api.upsertEvent('cal', exp!.body).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GcalError);
    expect((err as Error).message).toContain('No se pudo conectar con Google Calendar');
    expect(offline.fetchFn).toHaveBeenCalledTimes(RETRY_DELAYS_MS.length + 1);
  });

  it('un error definitivo no se reintenta', async () => {
    const forbidden = setup([() => googleError(403, 'forbidden')]);
    await expect(forbidden.api.upsertEvent('cal', exp!.body)).rejects.toMatchObject({ status: 403 });
    expect(forbidden.fetchFn).toHaveBeenCalledTimes(1);
    expect(forbidden.waits).toHaveLength(0);

    const expired = setup([() => json({}, 401)]);
    await expect(expired.api.upsertEvent('cal', exp!.body)).rejects.toThrow('La sesión de Google venció');
    expect(expired.fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe('carga en simultáneo', () => {
  /** API de mentira: cada evento tarda un poco; anota cuántos pedidos hay a la vez. */
  const slowApi = (failIds: string[] = []) => {
    const state = { inFlight: 0, max: 0, started: [] as string[] };
    const api = {
      async upsertEvent(_calendarId: string, body: { id: string }) {
        state.started.push(body.id);
        state.inFlight++;
        state.max = Math.max(state.max, state.inFlight);
        // Los que fallan tardan más: terminan desordenados respecto de la grilla.
        await new Promise((r) => setTimeout(r, failIds.indexOf(body.id) === 0 ? 30 : 5));
        state.inFlight--;
        if (failIds.includes(body.id)) throw new Error(`no entró ${body.id}`);
        return 'insertado' as const;
      },
    } as unknown as CalendarApi;
    return { api, state };
  };

  it('carga todo con varios pedidos a la vez, sin pasarse del tope, e informa el avance', async () => {
    const expected = manyExpected(10);
    const { api, state } = slowApi();
    const progress: string[] = [];
    const report = await uploadEvents(api, 'cal', expected, (d, t) => progress.push(`${d}/${t}`));
    expect(report).toEqual({ inserted: 10, updated: 0, failed: [] });
    expect(state.started).toHaveLength(10);
    expect(new Set(state.started).size).toBe(10);
    expect(state.max).toBe(UPLOAD_CONCURRENCY);
    expect(progress).toHaveLength(10);
    expect(progress.at(-1)).toBe('10/10');
  });

  it('un evento que falla no frena al resto, y los fallos se informan en el orden de la grilla', async () => {
    const expected = manyExpected(8);
    const { api } = slowApi(['dm1', 'dm5']);
    const report = await uploadEvents(api, 'cal', expected);
    expect(report.inserted).toBe(6);
    expect(report.failed.map((f) => f.expected.label)).toEqual(['Sesión 1', 'Sesión 5']);
    expect(report.failed[0]!.error).toBe('no entró dm1');
  });

  it('con menos eventos que el tope, o ninguno, también termina', async () => {
    const { api, state } = slowApi();
    expect(await uploadEvents(api, 'cal', manyExpected(2))).toMatchObject({ inserted: 2 });
    expect(state.max).toBe(2);
    expect(await uploadEvents(api, 'cal', [])).toEqual({ inserted: 0, updated: 0, failed: [] });
  });
});

describe('Exportar: avance de la carga a la vista', () => {
  let pinia: Pinia;
  let wrapper: VueWrapper | undefined;
  /** Los POST de eventos quedan esperando hasta que la prueba los suelta. */
  let release: () => void;
  let pendingInserts: number;
  let failInserts: boolean;

  const mountExport = async () => {
    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push('/exportar');
    wrapper = mount(ExportView, { global: { plugins: [pinia, router], stubs: { teleport: true } }, attachTo: document.body });
    await flushPromises();
    return wrapper;
  };
  const button = (w: VueWrapper, text: string) => w.findAll('button').find((b) => b.text().includes(text))!;
  /** El botón fijo "Exportar N sesiones" abre la hoja; ahí, "Cargar en Google Calendar". */
  const loadToGoogle = async (w: VueWrapper) => {
    await w.get('[data-test="export-open"]').trigger('click');
    await button(w, 'Cargar en Google Calendar').trigger('click');
  };

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    useScheduleStore().$patch({ schedule: scheduleFixture(), status: statusFixture(), now: NOW });
    useSettingsStore().$patch({ googleClientId: '123-abc.apps.googleusercontent.com' });
    useSettingsStore().setGcalCalendar({ id: 'dm@group.calendar.google.com', name: 'Deporte Motor' });
    document.body.innerHTML = '';
    pendingInserts = 0;
    failInserts = false;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (!url.startsWith(API)) return new Response('', { status: 200 });
        const path = decodeURIComponent(new URL(url).pathname.slice('/calendar/v3'.length));
        if (path.startsWith('/users/me/calendarList/')) return json({ id: 'dm@group.calendar.google.com', accessRole: 'owner' });
        if (/^\/calendars\/[^/]+\/events$/.test(path) && method === 'POST') {
          pendingInserts++;
          await gate;
          return failInserts ? googleError(403, 'forbidden') : json({ id: 'x' });
        }
        return json({ items: [] });
      }),
    );
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = undefined;
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, 'wakeLock');
  });

  it('mientras carga muestra cuánto va y pide no salir de la app; al terminar muestra el resultado', async () => {
    const total = useScheduleStore().exportItems.length;
    expect(total).toBeGreaterThan(0);
    const w = await mountExport();
    expect(w.find('[data-test="gcal-progress"]').exists()).toBe(false);

    await loadToGoogle(w);
    await flushPromises();
    // La carga está en curso (los pedidos todavía no volvieron): el avance tiene que estar a la vista, en la barra
    // fija con el botón que se tocó (la hoja de opciones ya se cerró).
    expect(w.find('[data-test="export-options"]').exists()).toBe(false);
    const progress = w.get('[data-test="export-bar"] [data-test="gcal-progress"]');
    expect(progress.text()).toContain(`Cargando 0 de ${total}…`);
    expect(progress.text()).toContain('Dejá la app abierta hasta que termine');
    expect(pendingInserts).toBe(Math.min(UPLOAD_CONCURRENCY, total));
    expect(w.get('[data-test="export-open"]').attributes('disabled')).toBeDefined();

    release();
    await flushPromises();
    await flushPromises();
    expect(w.find('[data-test="gcal-progress"]').exists()).toBe(false);
    expect(w.get('[data-test="gcal-log"]').text()).toContain(`Cargados: ${total} nuevos, 0 actualizados.`);
    expect(pendingInserts).toBe(total);
  });

  it('al terminar, la barra fija muestra el resumen y el detalle queda debajo de la lista', async () => {
    const total = useScheduleStore().exportItems.length;
    const w = await mountExport();
    await loadToGoogle(w);
    release();
    await flushPromises();
    await flushPromises();
    const note = w.get('[data-test="export-bar"] [data-test="export-note"]');
    expect(note.text()).toContain(`Cargados: ${total} nuevos, 0 actualizados.`);
    expect(note.text()).toContain(`Auditoría: 0 de ${total} OK.`);
    expect(note.classes()).not.toContain('err-text');
    // "Ver detalle" lleva a la sección con el registro y la auditoría, después de la lista.
    const scrolled = vi.fn();
    const section = w.get('[data-test="gcal-section"]').element as HTMLElement;
    section.scrollIntoView = scrolled;
    await button(w, 'Ver detalle').trigger('click');
    expect(scrolled).toHaveBeenCalled();
    const list = w.get('.export-day').element;
    expect(list.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('mantiene la pantalla encendida mientras escribe en el calendario y la suelta al terminar', async () => {
    const lock = { release: vi.fn(async () => undefined) };
    const request = vi.fn(async () => lock);
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
    const w = await mountExport();
    await loadToGoogle(w);
    await flushPromises();
    expect(request).toHaveBeenCalledWith('screen');
    expect(lock.release).not.toHaveBeenCalled();
    release();
    await flushPromises();
    await flushPromises();
    expect(lock.release).toHaveBeenCalledTimes(1);
  });

  it('si el navegador no deja mantener la pantalla encendida, carga igual', async () => {
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: vi.fn(async () => Promise.reject(new Error('NotAllowedError'))) } });
    const total = useScheduleStore().exportItems.length;
    const w = await mountExport();
    await loadToGoogle(w);
    release();
    await flushPromises();
    await flushPromises();
    expect(w.get('[data-test="gcal-log"]').text()).toContain(`Cargados: ${total} nuevos`);
  });

  it('si hubo eventos que no entraron, dice cómo reintentar', async () => {
    failInserts = true;
    const w = await mountExport();
    await loadToGoogle(w);
    release();
    await flushPromises();
    await flushPromises();
    const log = w.get('[data-test="gcal-log"]').text();
    expect(log).toContain('No se pudo cargar');
    expect(log).toContain('Para reintentar, volvé a tocar «Exportar» → «Cargar en Google Calendar»');
  });
});

/**
 * Exportar más simple: la suscripción primero (es lo recomendado: se actualiza sola), un botón fijo abajo para
 * exportar lo elegido y nada de lo que ya se corrió.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import ExportView from '../src/views/ExportView.vue';
import { routes } from '../src/router.ts';
import { downloadIcs } from '../src/lib/download.ts';
import { auditCalendar, type CalendarEvent } from '../src/gcal/audit.ts';
import { APP_MARK_KEY, toExpectedEvent } from '../src/gcal/mapping.ts';
import { useScheduleStore } from '../src/stores/schedule.ts';
import { NOW, scheduleFixture, statusFixture } from './helpers.ts';

vi.mock('../src/lib/download.ts', () => ({
  canShareFile: () => false,
  icsFile: (content: string, name: string) => ({ content, name }),
  downloadIcs: vi.fn(() => 'download'),
  shareIcs: vi.fn(async () => true),
}));

let wrapper: VueWrapper | undefined;
let pinia: Pinia;

const mountExport = async () => {
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push('/exportar');
  wrapper = mount(ExportView, { global: { plugins: [pinia, router], stubs: { teleport: true } }, attachTo: document.body });
  await flushPromises();
  return wrapper;
};

beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  useScheduleStore().$patch({ schedule: scheduleFixture(), status: statusFixture(), now: NOW });
  document.body.innerHTML = '';
  vi.mocked(downloadIcs).mockClear();
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});

describe('Exportar: la suscripción es lo recomendado', () => {
  it('arranca con la suscripción (marcada como recomendada) y después la exportación de sesiones sueltas', async () => {
    const w = await mountExport();
    const card = w.get('[data-test="subscribe-card"]');
    expect(card.text()).toContain('Recomendado');
    expect(card.text()).toContain('se actualizan solas');
    expect(card.get('a.btn-primary').attributes('href')).toMatch(/^webcal:\/\/.*deporte-motor\.ics$/);
    const order = ['[data-test="subscribe-card"]', '[data-test="series-feeds"]', '[data-test="export-pick"]'].map((s) => w.get(s).element);
    expect(order[0]!.compareDocumentPosition(order[1]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(order[1]!.compareDocumentPosition(order[2]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // El selector de período es parte de la exportación (la suscripción no depende de él).
    expect(w.get('[data-test="export-pick"]').find('.period-picker').exists()).toBe(true);
  });
});

describe('Exportar: lo ya corrido no se exporta', () => {
  it('lista y exporta solo lo que todavía no terminó (lo que está en vivo, sí) y dice cuántas ya pasaron', async () => {
    const store = useScheduleStore();
    const finished = store.items.filter((i) => i.finished);
    const upcoming = store.items.filter((i) => !i.finished);
    // El sábado de la fixture: ya se corrió lo del viernes y la clasificación de TC está en curso.
    expect(finished.length).toBeGreaterThan(0);
    expect(upcoming.some((i) => i.live)).toBe(true);

    const w = await mountExport();
    expect(w.findAll('.export-item')).toHaveLength(upcoming.length);
    expect(w.get('[data-test="export-count"]').text()).toBe(`${upcoming.length} de ${upcoming.length} sesiones elegidas`);
    expect(w.get('[data-test="export-past"]').text()).toBe(
      finished.length === 1
        ? 'Ya se corrió 1 sesión de este período: no se exporta.'
        : `Ya se corrieron ${finished.length} sesiones de este período: no se exportan.`,
    );
    expect(store.exportItems.map((i) => i.session.id)).toEqual(upcoming.map((i) => i.session.id));

    // El archivo lleva solo lo que falta correr.
    await w.get('[data-test="export-open"]').trigger('click');
    await w.findAll('[data-test="export-options"] button').find((b) => b.text().includes('Descargar archivo .ics'))!.trigger('click');
    const ics = vi.mocked(downloadIcs).mock.calls[0]![0];
    for (const i of upcoming) expect(ics).toContain(`UID:${i.session.id}@`);
    for (const i of finished) expect(ics).not.toContain(`UID:${i.session.id}@`);
    expect(w.find('[data-test="export-options"]').exists()).toBe(false);
    expect(w.get('[data-test="export-note"]').text()).toContain('Se descargó');
  });

  it('"Ninguna" y "Todas" actúan sobre lo que falta correr', async () => {
    const store = useScheduleStore();
    const upcoming = store.exportableItems.length;
    const w = await mountExport();
    const btn = (text: string) => w.findAll('button').find((b) => b.text() === text)!;
    await btn('Ninguna').trigger('click');
    expect(store.exportItems).toHaveLength(0);
    expect(store.excludedIds).toHaveLength(upcoming);
    const open = w.get('[data-test="export-open"]');
    expect(open.text()).toBe('Elegí al menos una sesión');
    expect(open.attributes('disabled')).toBeDefined();
    await btn('Todas').trigger('click');
    expect(store.exportItems).toHaveLength(upcoming);
    expect(w.get('[data-test="export-open"]').text()).toBe(`Exportar ${upcoming} sesiones`);
  });

  it('con todo el período ya corrido: lo dice, no muestra el botón y ofrece los próximos findes', async () => {
    // Domingo 15/11 a las 23:59 en Argentina: "Este finde" todavía es el de San Nicolás, ya terminado.
    useScheduleStore().$patch({ now: '2026-11-16T02:59:00Z' });
    const store = useScheduleStore();
    expect(store.items.length).toBeGreaterThan(0);
    expect(store.exportableItems).toHaveLength(0);
    const w = await mountExport();
    const empty = w.get('[data-test="export-empty"]');
    expect(empty.text()).toContain(`Las ${store.items.length} sesiones de este período ya se corrieron.`);
    expect(w.findAll('.export-item')).toHaveLength(0);
    expect(w.find('[data-test="export-bar"]').exists()).toBe(false);
    await empty.get('button').trigger('click');
    expect(store.preset).toBe('proximos-2-findes');
  });
});

describe('Exportar: botón fijo abajo', () => {
  it('"Exportar N sesiones" queda en una barra fija y abre las formas de exportar', async () => {
    const n = useScheduleStore().exportItems.length;
    const w = await mountExport();
    const bar = w.get('[data-test="export-bar"]');
    expect(bar.get('[data-test="export-open"]').text()).toBe(`Exportar ${n} sesiones`);
    // La barra va después de la lista (sticky: se pega abajo mientras la lista está a la vista).
    const lastDay = w.findAll('.export-day').at(-1)!.element;
    expect(lastDay.compareDocumentPosition(bar.element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(w.find('[data-test="export-options"]').exists()).toBe(false);
    await bar.get('[data-test="export-open"]').trigger('click');
    const sheet = w.get('[role="dialog"]');
    expect(sheet.attributes('aria-label')).toBe(`Exportar ${n} sesiones`);
    expect(w.get('[data-test="export-options"]').text()).toContain('Descargar archivo .ics');
    await w.get('[aria-label="Cerrar"]').trigger('click');
    expect(w.find('[data-test="export-options"]').exists()).toBe(false);
  });
});

describe('Google Calendar: lo ya corrido no se ofrece borrar', () => {
  it('un evento de la app que ya terminó no cuenta como sobrante; uno por venir, sí', () => {
    const s = scheduleFixture();
    const session = s.sessions[0]!;
    const expected = [toExpectedEvent({ session, event: s.events.find((e) => e.id === session.eventId), series: s.series.find((x) => x.id === session.seriesId)! })];
    const mark = { extendedProperties: { private: { [APP_MARK_KEY]: '1' } } };
    const actual: CalendarEvent[] = [
      // Sesión del viernes, ya corrida: ya no está en lo que se exporta, pero no hay que borrarla.
      { id: 'dm0000000000000001', summary: 'Ya corrida', start: { dateTime: '2026-11-13T10:00:00-03:00' }, end: { dateTime: '2026-11-13T11:00:00-03:00' }, ...mark },
      // Por venir y ya no está en la agenda: sobrante de verdad.
      { id: 'dm0000000000000002', summary: 'Cancelada', start: { dateTime: '2026-11-15T10:00:00-03:00' }, end: { dateTime: '2026-11-15T11:00:00-03:00' }, ...mark },
    ];
    expect(auditCalendar(expected, actual, undefined, NOW).extras.map((e) => e.summary)).toEqual(['Cancelada']);
    // Sin "ahora" (como antes), las dos.
    expect(auditCalendar(expected, actual).extras).toHaveLength(2);
  });
});

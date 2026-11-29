/**
 * Agenda por hora (todas las sesiones en orden, sin agrupar por categoría, con el resultado de las terminadas),
 * "Lo que pasó" (resultados del día, en la vista por evento) y calendario del mes.
 */
// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import type { EventResultsFile } from '@dm/shared';
import AgendaView from '../src/views/AgendaView.vue';
import CalendarView from '../src/views/CalendarView.vue';
import DaySummary from '../src/components/DaySummary.vue';
import SessionTimeline from '../src/components/SessionTimeline.vue';
import { routes } from '../src/router.ts';
import { useScheduleStore } from '../src/stores/schedule.ts';
import { PERSISTED_SETTINGS, useSettingsStore } from '../src/stores/settings.ts';
import { useResultsStore } from '../src/stores/results.ts';
import { sessionsInPeriod } from '../src/lib/grid.ts';
import { WEEKEND } from '../src/lib/agenda.ts';
import { buildDaySummary, resultLine, summaryKind, summaryResultsToLoad, summaryTitle } from '../src/lib/daySummary.ts';
import { calendarEntries, daySeries, monthTitle, monthWeeks, shiftMonth } from '../src/lib/monthCalendar.ts';
import { NOW, fixture, scheduleFixture, statusFixture } from './helpers.ts';

const AR = 'America/Argentina/Buenos_Aires';
const all = () => true;
const TC_RESULTS = () => fixture<EventResultsFile>('results/tc/ev-tc-sannicolas.json');
/** El finde de San Nicolás (viernes 13 a domingo 15, en Argentina). */
const FINDE = { startUtc: '2026-11-13T03:00:00Z', endUtc: '2026-11-16T03:00:00Z' };

let pinia: Pinia;

beforeEach(() => {
  pinia = createPinia();
  setActivePinia(pinia);
  useScheduleStore().$patch({ schedule: scheduleFixture(), status: statusFixture(), now: NOW });
  document.body.innerHTML = '';
});

async function mountAt(component: object, path: string): Promise<{ wrapper: VueWrapper; router: Router }> {
  const router = createRouter({ history: createMemoryHistory(), routes });
  await router.push(path);
  const wrapper = mount(component, { global: { plugins: [pinia, router] } });
  await flushPromises();
  return { wrapper, router };
}

const lineTexts = (w: VueWrapper) =>
  w.findAll('.timeline-line').map((l) => `${l.get('.timeline-series').text()} ${l.get('.session-name').text().replace(/^.*· /, '')}`);

describe('"Lo que pasó": resumen del día', () => {
  const items = () => sessionsInPeriod(scheduleFixture(), FINDE, all, NOW);

  it('tipo de sesión: carreras y clasificaciones van siempre; las prácticas, a pedido', () => {
    expect(summaryKind('carrera')).toBe('carrera');
    expect(summaryKind('sprint')).toBe('carrera');
    expect(summaryKind('etapa')).toBe('carrera');
    expect(summaryKind('clasificacion')).toBe('clasificacion');
    expect(summaryKind('practica')).toBe('otra');
    expect(summaryKind('warmup')).toBe('otra');
  });

  it('solo lo terminado: la práctica con resultado y la clasificación aunque su resultado no esté publicado', () => {
    const rows = buildDaySummary(items(), { 'tc/ev-tc-sannicolas': { status: 'ok', data: TC_RESULTS() } });
    expect(rows.map((r) => [r.item.series.id, r.item.session.name, r.kind, r.state])).toEqual([
      ['tc', 'Entrenamiento 1', 'otra', 'ok'],
      ['motogp', 'Clasificación 2', 'clasificacion', 'pendiente'],
    ]);
    // La clasificación de TC está en curso y las del domingo todavía no se corrieron: no aparecen.
    expect(rows[0]!.line).toMatch(/^Más rápido: Werner/);
  });

  it('mientras baja el archivo de resultados queda "cargando"; solo se pide lo que tiene resultado', () => {
    expect(buildDaySummary(items(), {}).map((r) => r.state)).toEqual(['cargando', 'pendiente']);
    expect(summaryResultsToLoad(items())).toEqual([{ seriesId: 'tc', eventId: 'ev-tc-sannicolas' }]);
  });

  it('el resultado en una línea: podio para carreras y clasificaciones, el más rápido para prácticas', () => {
    const rows = TC_RESULTS().sessions[0]!.rows;
    expect(resultLine('carrera', rows)).toBe('1. Werner · 2. Santero · 3. Canapino');
    expect(resultLine('clasificacion', rows)).toBe('1. Werner · 2. Santero · 3. Canapino');
    expect(resultLine('otra', rows)).toMatch(/^Más rápido: Werner/);
    expect(resultLine('carrera', [])).toBe('');
  });

  it('título según el día elegido', () => {
    const today = '2026-11-14';
    expect(summaryTitle(today, today, AR)).toBe('Lo que pasó hoy');
    expect(summaryTitle('2026-11-13', today, AR)).toBe('Lo que pasó ayer');
    expect(summaryTitle(WEEKEND, today, AR)).toBe('Lo que pasó este finde');
    expect(summaryTitle('2026-11-07', today, AR)).toBe('Lo que pasó el sáb 7 nov');
  });
});

describe('calendario del mes (lógica)', () => {
  it('semanas de lunes a domingo, completando con los meses vecinos', () => {
    const weeks = monthWeeks('2026-11');
    expect(weeks).toHaveLength(6);
    expect(weeks[0]![0]).toEqual({ date: '2026-10-26', day: 26, inMonth: false });
    expect(weeks[0]![6]).toEqual({ date: '2026-11-01', day: 1, inMonth: true });
    expect(weeks[5]![6]).toEqual({ date: '2026-12-06', day: 6, inMonth: false });
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(monthTitle('2026-11')).toBe('Noviembre 2026');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
  });

  it('cada día con sus eventos: primero los que tienen horario (por hora), después los de horarios a confirmar', () => {
    const map = calendarEntries(scheduleFixture(), '2026-11-01', '2026-11-30', AR, (s) => s.enabled);
    const day = map.get('2026-11-14')!;
    expect(day.map((e) => [e.series.id, e.sessions.map((s) => s.name)])).toEqual([
      ['motogp', ['Clasificación 2']],
      ['tc', ['Clasificación']],
      ['tc-pista', []],
    ]);
    // Un evento con cronograma aparece solo los días en que tiene sesiones; uno sin horarios, toda su fecha.
    expect(map.get('2026-11-28')!.map((e) => e.series.id)).toEqual(['f2']);
    expect(map.get('2026-11-13')!.map((e) => e.series.id)).toEqual(['tc', 'tc-pista']);
    expect(map.has('2026-11-17')).toBe(false);
    // Una categoría deshabilitada no aparece; Daytona (febrero) queda fuera del rango pedido.
    expect([...map.values()].flat().some((e) => e.series.id === 'top-race' || e.series.id === 'nascar-cup')).toBe(false);
    expect(daySeries(day).map((s) => s.id)).toEqual(['motogp', 'tc', 'tc-pista']);
  });

  it('el día de cada sesión es el de la zona del usuario', () => {
    // Entrenamiento 1 de TC: viernes 14:00 en Argentina, sábado 06:00 en Nueva Zelanda.
    const nz = calendarEntries(scheduleFixture(), '2026-11-13', '2026-11-14', 'Pacific/Auckland', (s) => s.id === 'tc');
    expect(nz.get('2026-11-14')!.map((e) => e.sessions.map((s) => s.name))).toEqual([['Entrenamiento 1']]);
    expect(nz.has('2026-11-13')).toBe(false);
  });

  it('la franja de la Agenda se estira hasta un día elegido desde el calendario', () => {
    const store = useScheduleStore();
    expect(store.strip.some((d) => d.value === '2027-02-14')).toBe(false);
    store.setAgendaDay('2027-02-14');
    expect(store.strip.some((d) => d.value === '2027-02-14')).toBe(true);
    expect(store.strip.some((d) => d.value === '2026-11-07')).toBe(true);
  });
});

describe('Agenda por hora', () => {
  it('es lo predeterminado y se guarda en el dispositivo', () => {
    expect(useSettingsStore().agendaLayout).toBe('hora');
    expect(PERSISTED_SETTINGS).toContain('agendaLayout');
    expect(PERSISTED_SETTINGS).toContain('agendaOnlyFollowed');
  });

  it('el día de hoy: todas las sesiones en una sola lista, en orden de hora y no por categoría', async () => {
    const { wrapper } = await mountAt(AgendaView, '/');
    expect(wrapper.find('.event-card').exists()).toBe(false);
    expect(wrapper.get('[data-test="layout-hora"]').attributes('aria-pressed')).toBe('true');
    // Lo ya terminado va plegado: lo que sigue queda primero.
    expect(lineTexts(wrapper)).toEqual(['TC Clasificación']);
    expect(wrapper.get('.timeline-line.live').text()).toContain('En vivo');
    const fold = wrapper.get('[data-test="timeline-finished"]');
    expect(fold.text()).toBe('Ya terminaron 1 · Ver resultados');
    await fold.trigger('click');
    expect(lineTexts(wrapper)).toEqual(['MotoGP Clasificación 2', 'TC Clasificación']);
    expect(wrapper.get('.timeline-line.finished').text()).toContain('06:50');
    expect(wrapper.get('[data-test="timeline-finished"]').text()).toBe('Ocultar lo que ya terminó');
  });

  it('un día que ya terminó se ve entero, sin plegar', async () => {
    const { wrapper } = await mountAt(AgendaView, '/');
    useScheduleStore().setAgendaDay('2026-11-13');
    await flushPromises();
    expect(lineTexts(wrapper)).toEqual(['TC Entrenamiento 1']);
    expect(wrapper.find('[data-test="timeline-finished"]').exists()).toBe(false);
  });

  it('"Finde": las categorías se intercalan según la hora, con subtítulos por día', async () => {
    const { wrapper } = await mountAt(AgendaView, '/');
    await wrapper.get('.weekend-tab').trigger('click');
    await flushPromises();
    expect(lineTexts(wrapper)).toEqual(['TC Clasificación', 'Copa Truck Carrera 1', 'MotoGP Carrera', 'TC Final']);
    await wrapper.get('[data-test="timeline-finished"]').trigger('click');
    expect(wrapper.findAll('.session-timeline .session-day-head').map((h) => h.text())).toEqual(['Viernes 13', 'Sábado 14', 'Domingo 15']);
    expect(lineTexts(wrapper)).toEqual([
      'TC Entrenamiento 1',
      'MotoGP Clasificación 2',
      'TC Clasificación',
      'Copa Truck Carrera 1',
      'MotoGP Carrera',
      'TC Final',
    ]);
    // La próxima sesión del finde se destaca con su cuenta regresiva.
    expect(wrapper.get('.timeline-line.next').text()).toContain('Carrera 1');
    // Lo que todavía no tiene cronograma sigue al final.
    expect(wrapper.get('.pending-card').text()).toContain('TC Pista');
  });

  it('"Por evento" vuelve a la vista agrupada y queda elegida', async () => {
    const { wrapper } = await mountAt(AgendaView, '/');
    await wrapper.get('[data-test="layout-evento"]').trigger('click');
    await flushPromises();
    expect(useSettingsStore().agendaLayout).toBe('evento');
    expect(wrapper.find('.session-timeline').exists()).toBe(false);
    expect(wrapper.findAll('.event-card').length).toBeGreaterThan(0);
    await wrapper.get('[data-test="layout-hora"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('.session-timeline').exists()).toBe(true);
  });

  it('las seguidas llevan estrella y "Las que sigo" deja solo esas', async () => {
    const { wrapper } = await mountAt(AgendaView, '/');
    expect(wrapper.find('[data-test="only-followed"]').exists()).toBe(false);
    useSettingsStore().$patch({ followedSeries: ['tc'] });
    await flushPromises();
    await wrapper.get('[data-test="timeline-finished"]').trigger('click');
    expect(wrapper.findAll('.timeline-line').map((l) => l.find('.timeline-star').exists())).toEqual([false, true]);
    await wrapper.get('[data-test="only-followed"]').trigger('click');
    await flushPromises();
    expect(useSettingsStore().agendaOnlyFollowed).toBe(true);
    expect(lineTexts(wrapper)).toEqual(['TC Clasificación']);
  });

  it('con "Las que sigo", un día en que no corren lo dice y deja ver todas', async () => {
    useSettingsStore().$patch({ followedSeries: ['f1'], agendaOnlyFollowed: true });
    const { wrapper } = await mountAt(AgendaView, '/');
    const empty = wrapper.get('[data-test="followed-empty"]');
    expect(empty.text()).toContain('Hoy no corren tus categorías');
    expect(empty.text()).toContain('Gran Premio de Qatar');
    expect(wrapper.find('.timeline-line').exists()).toBe(false);
    await empty.get('button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-test="followed-empty"]').exists()).toBe(false);
    expect(lineTexts(wrapper)).toEqual(['TC Clasificación']);
    expect(wrapper.find('[data-test="timeline-finished"]').exists()).toBe(true);
  });

  it('el acceso al calendario está junto a la franja de días', async () => {
    const { wrapper } = await mountAt(AgendaView, '/');
    expect(wrapper.get('[data-test="open-calendar"]').attributes('href')).toBe('/calendario');
  });
});

describe('Agenda por hora: el resultado en cada sesión terminada', () => {
  const tcResultsLink = () => {
    const id = scheduleFixture().sessions.find((s) => s.eventId === 'ev-tc-sannicolas' && s.name === 'Entrenamiento 1')!.id;
    return `/evento/ev-tc-sannicolas?tab=resultados&session=${id}`;
  };

  it('no hay un bloque aparte de "Lo que pasó": cada renglón terminado lleva su resultado y va directo a él', async () => {
    useResultsStore().$patch({ results: { 'tc/ev-tc-sannicolas': { status: 'ok', data: TC_RESULTS() } } });
    const { wrapper } = await mountAt(AgendaView, '/');
    useScheduleStore().setAgendaDay('2026-11-13');
    await flushPromises();
    expect(wrapper.find('[data-test="day-summary"]').exists()).toBe(false);
    const line = wrapper.get('.timeline-line.finished');
    expect(line.get('[data-test="timeline-result"]').text()).toMatch(/^Más rápido: Werner/);
    const link = line.get('a.session-line-btn');
    expect(link.attributes('href')).toBe(tcResultsLink());
    // Ya terminó: no se ofrece la transmisión.
    expect(line.text()).not.toContain('TV a confirmar');
  });

  it('el podio no se parte entre el puesto y el nombre; una sesión ya corrida no muestra "Cambió"', async () => {
    useResultsStore().$patch({ results: { 'tc/ev-tc-sannicolas': { status: 'ok', data: TC_RESULTS() } } });
    const base = sessionsInPeriod(scheduleFixture(), FINDE, (s) => s.id === 'tc', NOW).find((i) => i.session.name === 'Entrenamiento 1')!;
    const race = { ...base, session: { ...base.session, type: 'carrera' as const, name: 'Final', changedAt: '2026-11-12T10:00:00Z' } };
    const wrapper = mount(SessionTimeline, {
      props: { items: [race] },
      global: { plugins: [pinia, createRouter({ history: createMemoryHistory(), routes })] },
    });
    await flushPromises();
    expect(wrapper.get('[data-test="timeline-result"]').text()).toBe('1. Werner · 2. Santero · 3. Canapino');
    expect(wrapper.find('.badge-warn').exists()).toBe(false);
  });

  it('una carrera o clasificación terminada sin resultado publicado lo dice y abre la ficha de la sesión', async () => {
    const { wrapper } = await mountAt(AgendaView, '/');
    await wrapper.get('[data-test="timeline-finished"]').trigger('click');
    const line = wrapper.get('.timeline-line.finished');
    expect(line.text()).toContain('MotoGP · Clasificación 2');
    expect(line.text()).toContain('Terminó · resultado todavía no publicado');
    expect(line.find('a').exists()).toBe(false);
    expect(document.body.querySelector('.session-sheet')).toBeNull();
    await line.get('button.session-line-btn').trigger('click');
    await flushPromises();
    expect(document.body.querySelector('.session-sheet')?.textContent).toContain('MotoGP');
  });

  it('en "Finde": resultados en lo terminado y transmisión en lo que viene; lo plegado no se descarga', async () => {
    const { wrapper } = await mountAt(AgendaView, '/');
    await wrapper.get('.weekend-tab').trigger('click');
    await flushPromises();
    // Plegado: el resultado del Entrenamiento 1 de TC todavía no se pidió.
    expect(useResultsStore().results['tc/ev-tc-sannicolas']).toBeUndefined();
    await wrapper.get('[data-test="timeline-finished"]').trigger('click');
    await flushPromises();
    expect(useResultsStore().results['tc/ev-tc-sannicolas']).toBeDefined();
    useResultsStore().$patch({ results: { 'tc/ev-tc-sannicolas': { status: 'ok', data: TC_RESULTS() } } });
    await flushPromises();
    const results = wrapper.findAll('[data-test="timeline-result"]').map((r) => r.text());
    expect(results).toHaveLength(1);
    expect(results[0]).toMatch(/^Más rápido: Werner/);
    expect(wrapper.get('.timeline-line.next .session-sub').text()).not.toBe('');
  });
});

describe('Agenda por evento: "Lo que pasó"', () => {
  // El bloque "Lo que pasó" queda en la vista por evento (en "Por hora" el resultado va en cada renglón).
  beforeEach(() => {
    useSettingsStore().$patch({ agendaLayout: 'evento' });
  });

  it('hoy: lo ya terminado arriba, aunque el resultado todavía no esté publicado', async () => {
    const { wrapper } = await mountAt(AgendaView, '/');
    const summary = wrapper.get('[data-test="day-summary"]');
    expect(summary.get('.card-title').text()).toBe('Lo que pasó hoy');
    const rows = summary.findAll('.day-summary-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain('MotoGP · Clasificación 2');
    expect(rows[0]!.text()).toContain('resultado todavía no publicado');
    expect(rows[0]!.attributes('href')).toBe('/evento/ev-motogp-valencia?tab=resultados&session=b1b2c3d4e5f60001');
  });

  it('en "Finde": carreras y clasificaciones primero; las prácticas, al tocar "Ver también"', async () => {
    useResultsStore().$patch({ results: { 'tc/ev-tc-sannicolas': { status: 'ok', data: TC_RESULTS() } } });
    const { wrapper } = await mountAt(AgendaView, '/');
    await wrapper.get('.weekend-tab').trigger('click');
    await flushPromises();
    const summary = wrapper.get('[data-test="day-summary"]');
    expect(summary.get('.card-title').text()).toBe('Lo que pasó este finde');
    expect(summary.findAll('.day-summary-row').map((r) => r.text())).toHaveLength(1);
    const more = summary.get('[data-test="day-summary-more"]');
    expect(more.text()).toBe('Ver también las prácticas (1)');
    await more.trigger('click');
    const rows = summary.findAll('.day-summary-row');
    expect(rows.map((r) => r.get('strong').text())).toEqual(['TC', 'MotoGP']);
    expect(rows[0]!.get('.day-summary-result').text()).toMatch(/^Más rápido: Werner/);
    // En el finde se muestra también el día.
    expect(rows[0]!.text()).toContain('vie 14:00');
  });

  it('ayer (el día ya terminó): todo a la vista, con el resultado', async () => {
    useResultsStore().$patch({ results: { 'tc/ev-tc-sannicolas': { status: 'ok', data: TC_RESULTS() } } });
    const { wrapper } = await mountAt(AgendaView, '/');
    useScheduleStore().setAgendaDay('2026-11-13');
    await flushPromises();
    const summary = wrapper.get('[data-test="day-summary"]');
    expect(summary.get('.card-title').text()).toBe('Lo que pasó ayer');
    const rows = summary.findAll('.day-summary-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text()).toContain('TC · Entrenamiento 1 14:00');
    expect(rows[0]!.get('.day-summary-result').text()).toMatch(/^Más rápido: Werner/);
    expect(summary.find('[data-test="day-summary-all"]').exists()).toBe(false);
  });

  it('mientras el día sigue, solo lo último; "Ver todo lo que pasó" muestra el resto', async () => {
    const base = sessionsInPeriod(scheduleFixture(), FINDE, (s) => s.id === 'motogp', NOW)[0]!;
    // Cinco carreras ya corridas (sin resultado publicado todavía), cada una una hora después de la anterior.
    const items = [0, 1, 2, 3, 4].map((i) => ({
      ...base,
      finished: true,
      session: { ...base.session, id: `s${i}`, type: 'carrera' as const, name: `Carrera ${i + 1}`, startUtc: `2026-11-14T1${i}:00:00Z`, hasResults: false },
    }));
    const wrapper = mount(DaySummary, {
      props: { items, title: 'Lo que pasó hoy', date: '2026-11-14', compact: true },
      global: { plugins: [pinia, createRouter({ history: createMemoryHistory(), routes })] },
    });
    await flushPromises();
    const names = () => wrapper.findAll('.day-summary-row').map((r) => r.text().replace(/^.*· (Carrera \d).*$/, '$1'));
    expect(names()).toEqual(['Carrera 3', 'Carrera 4', 'Carrera 5']);
    await wrapper.get('[data-test="day-summary-all"]').trigger('click');
    expect(names()).toEqual(['Carrera 1', 'Carrera 2', 'Carrera 3', 'Carrera 4', 'Carrera 5']);
    expect(wrapper.find('[data-test="day-summary-all"]').exists()).toBe(false);
  });

  it('una sesión que empezó el día anterior (antes de la medianoche) muestra también su día', async () => {
    const base = sessionsInPeriod(scheduleFixture(), FINDE, (s) => s.id === 'motogp', NOW)[0]!;
    // 02:50 UTC del sábado = viernes 23:50 en Argentina.
    const item = { ...base, finished: true, session: { ...base.session, startUtc: '2026-11-14T02:50:00Z' } };
    const wrapper = mount(DaySummary, {
      props: { items: [item], title: 'Lo que pasó hoy', date: '2026-11-14' },
      global: { plugins: [pinia, createRouter({ history: createMemoryHistory(), routes })] },
    });
    await flushPromises();
    expect(wrapper.get('.day-summary-row').text()).toContain('vie 23:50');
  });

  it('un día que todavía no llegó no tiene resumen', async () => {
    const { wrapper } = await mountAt(AgendaView, '/');
    useScheduleStore().setAgendaDay('2026-11-27');
    await flushPromises();
    expect(wrapper.find('[data-test="day-summary"]').exists()).toBe(false);
    expect(wrapper.get('.event-card').text()).toContain('Práctica 1');
  });
});

describe('Calendario', () => {
  const panelRows = (w: VueWrapper) => w.get('[data-test="cal-day"]').findAll('.cal-entry');

  it('abre en el mes de hoy con el día de hoy elegido y sus eventos', async () => {
    const { wrapper } = await mountAt(CalendarView, '/calendario');
    expect(wrapper.get('[data-test="cal-title"]').text()).toBe('Noviembre 2026');
    const today = wrapper.get('.cal-day[data-date="2026-11-14"]');
    expect(today.classes()).toEqual(expect.arrayContaining(['today', 'selected', 'busy']));
    expect(today.findAll('.cal-dot')).toHaveLength(3);
    expect(wrapper.get('[data-test="cal-day"] .card-title').text()).toContain('Sábado 14 de noviembre');
    expect(panelRows(wrapper).map((r) => r.text())).toEqual([
      expect.stringContaining('MotoGP · Gran Premio de la Comunitat Valenciana'),
      expect.stringContaining('TC · Fecha 14 – San Nicolás'),
      expect.stringContaining('TC Pista · Fecha 14 – San Nicolás'),
    ]);
    expect(panelRows(wrapper)[0]!.text()).toContain('06:50 Clasificación 2');
    expect(panelRows(wrapper)[1]!.text()).toContain('En vivo');
    expect(panelRows(wrapper)[2]!.text()).toContain('Horarios a confirmar');
    expect(panelRows(wrapper)[0]!.attributes('href')).toBe('/evento/ev-motogp-valencia');
    expect(wrapper.find('[data-test="cal-today"]').exists()).toBe(false);
  });

  it('tocar un día muestra sus eventos y queda en la dirección; "Ver los horarios" lleva a la Agenda en ese día', async () => {
    const { wrapper, router } = await mountAt(CalendarView, '/calendario');
    await wrapper.get('.cal-day[data-date="2026-11-27"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query.dia).toBe('2026-11-27');
    expect(panelRows(wrapper).map((r) => r.text())).toEqual([expect.stringContaining('10:30 Práctica 1')]);
    await wrapper.get('[data-test="cal-open-day"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.path).toBe('/');
    expect(useScheduleStore().selectedDay).toBe('2026-11-27');
  });

  it('un día sin carreras ofrece ir a la próxima fecha', async () => {
    const { wrapper } = await mountAt(CalendarView, '/calendario?dia=2026-11-17');
    expect(wrapper.get('[data-test="cal-day"]').text()).toContain('No hay carreras este día.');
    const next = wrapper.get('[data-test="cal-next-date"]');
    expect(next.text()).toBe('Próxima: viernes 27 nov');
    await next.trigger('click');
    await flushPromises();
    expect(wrapper.get('.cal-day.selected').attributes('data-date')).toBe('2026-11-27');
  });

  it('se mueve de mes sin perder el día elegido; "Hoy" vuelve', async () => {
    const { wrapper, router } = await mountAt(CalendarView, '/calendario');
    await wrapper.get('[data-test="cal-next"]').trigger('click');
    expect(wrapper.get('[data-test="cal-title"]').text()).toBe('Diciembre 2026');
    expect(wrapper.find('.cal-day[data-date="2026-12-15"]').exists()).toBe(true);
    await wrapper.get('[data-test="cal-today"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-test="cal-title"]').text()).toBe('Noviembre 2026');
    expect(router.currentRoute.value.query.dia).toBeUndefined();
    // Con un día elegido en la dirección (al volver desde un evento), abre en su mes.
    const other = await mountAt(CalendarView, '/calendario?dia=2027-02-14');
    expect(other.wrapper.get('[data-test="cal-title"]').text()).toBe('Febrero 2027');
  });

  it('"Las que sigo" deja solo los eventos de las categorías seguidas', async () => {
    useSettingsStore().$patch({ followedSeries: ['f1'] });
    const { wrapper } = await mountAt(CalendarView, '/calendario');
    await wrapper.get('[data-test="cal-only-followed"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('.cal-day[data-date="2026-11-14"]').findAll('.cal-dot')).toHaveLength(0);
    expect(wrapper.get('.cal-day[data-date="2026-11-29"]').findAll('.cal-dot')).toHaveLength(1);
    expect(wrapper.get('[data-test="cal-day"]').text()).toContain('No hay carreras este día.');
  });
});

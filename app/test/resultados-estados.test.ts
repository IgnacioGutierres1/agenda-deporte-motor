import { beforeEach, describe, expect, it } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { createMemoryHistory, createRouter } from 'vue-router';
import type { EventResultsFile } from '@dm/shared';
import EventView from '../src/views/EventView.vue';
import { routes } from '../src/router.ts';
import { useResultsStore } from '../src/stores/results.ts';
import { useScheduleStore } from '../src/stores/schedule.ts';
import { lapsGapText, resultTimeText, statusCode, statusMeaning } from '../src/lib/resultStatus.ts';
import { NOW, scheduleFixture, statusFixture } from './helpers.ts';

describe('estados de los resultados', () => {
  it('código corto para la columna de puesto', () => {
    expect(statusCode('DISQUALIFIED')).toBe('DSQ');
    expect(statusCode('DQ')).toBe('DSQ');
    expect(statusCode('dnf')).toBe('DNF');
    expect(statusCode('RET')).toBe('DNF');
    expect(statusCode('NOTONRESTARTGRID')).toBe('DNF');
    expect(statusCode('OUTOFLAPS')).toBe('NC');
    expect(statusCode('Not Classified')).toBe('NC');
    expect(statusCode('did-not-start')).toBe('DNS');
    expect(statusCode('Sin tiempo')).toBeNull();
    expect(statusCode('Accident')).toBeNull();
    expect(statusCode(undefined)).toBeNull();
  });

  it('el significado en castellano', () => {
    expect(statusMeaning('DISQUALIFIED')).toBe('Descalificado');
    expect(statusMeaning('DNF')).toBe('Abandonó');
    expect(statusMeaning('NOTONRESTARTGRID')).toBe('No largó la relargada');
    expect(statusMeaning('Accident')).toBe('Accident');
    expect(statusMeaning(undefined)).toBe('');
  });

  it('diferencias en vueltas en castellano', () => {
    expect(lapsGapText('+1 Lap')).toBe('+1 vuelta');
    expect(lapsGapText('+9 laps')).toBe('+9 vueltas');
    expect(lapsGapText('+2 vueltas')).toBe('+2 vueltas');
    expect(lapsGapText('+5.338')).toBe('+5.338');
  });

  it('la columna de tiempo no repite un estado que ya está en el puesto', () => {
    expect(resultTimeText({ pos: 1, time: '34:09.493' })).toBe('34:09.493');
    expect(resultTimeText({ pos: 20, gap: '+1 Lap' })).toBe('+1 vuelta');
    expect(resultTimeText({ pos: null, status: 'DISQUALIFIED' })).toBe('');
    expect(resultTimeText({ pos: null, status: 'Sin tiempo' })).toBe('Sin tiempo');
    expect(resultTimeText({ pos: 7, status: 'Accident' })).toBe('');
  });
});

describe('tabla de resultados', () => {
  let pinia: Pinia;
  const QATAR = 'ev-f1-qatar';
  const source = { url: 'https://example.com', title: 'F1', kind: 'api', method: 'directo', fetchedAt: '2026-11-29T20:00:00Z' } as const;

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
    useScheduleStore().$patch({ schedule: scheduleFixture(), status: statusFixture(), now: NOW });
  });

  it('un descalificado muestra "DSQ" en el puesto y nada en el tiempo (el nombre no se aprieta)', async () => {
    const schedule = scheduleFixture();
    const sessions = schedule.sessions.filter((s) => s.eventId === QATAR);
    for (const s of sessions) s.hasResults = true;
    const race = sessions.find((s) => s.type === 'carrera')!;
    const results: EventResultsFile = {
      seriesId: 'f1',
      eventId: QATAR,
      updatedAt: '2026-11-29T20:00:00Z',
      sessions: [
        {
          sessionId: race.id,
          rows: [
            { pos: 1, driver: 'Senna Agius', team: 'Intact GP', laps: 22, time: '34:09.493', points: 25 },
            { pos: 2, driver: 'Izan Guevara', team: 'Pramac', laps: 21, gap: '+1 Lap', points: 20 },
            { pos: null, status: 'DISQUALIFIED', driver: 'Jose Antonio Rueda', team: 'KTM Ajo', laps: 22 },
            { pos: null, status: 'Sin tiempo', driver: 'Ivan Ortola' },
          ],
          source,
        },
      ],
    };
    useScheduleStore().$patch({ schedule, now: '2026-11-30T12:00:00Z' });
    useResultsStore().results[`f1/${QATAR}`] = { status: 'ok', data: results };
    const router = createRouter({ history: createMemoryHistory(), routes });
    await router.push(`/evento/${QATAR}?tab=resultados`);
    const wrapper = mount(EventView, { global: { plugins: [pinia, router] } });
    await flushPromises();

    const rows = wrapper.findAll('table.results tbody tr').map((tr) => tr.findAll('td').map((td) => td.text()));
    // Puesto, piloto (con número y equipo), vueltas, tiempo, puntos.
    expect(rows[1]![3]).toBe('+1 vuelta');
    expect(rows[2]![0]).toBe('DSQ');
    expect(rows[2]![3]).toBe('');
    expect(rows[3]![0]).toBe('—');
    expect(rows[3]![3]).toBe('Sin tiempo');
    const dsq = wrapper.findAll('table.results tbody tr')[2]!.get('td.pos');
    expect(dsq.attributes('title')).toBe('Descalificado');
    // La tabla va dentro de un contenedor que se desliza de costado si no entra.
    expect(wrapper.find('.results-scroll table.results').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('DISQUALIFIED');
  });
});

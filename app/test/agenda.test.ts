import { describe, expect, it } from 'vitest';
import { agendaPeriod, dayStrip, groupByEvent, nextEventOf, pastEventsOf, WEEK } from '../src/lib/agenda.ts';
import { racingThisWeek } from '../src/lib/onboarding.ts';
import type { GridItem } from '../src/lib/grid.ts';
import { NOW, scheduleFixture } from './helpers.ts';

const AR = 'America/Argentina/Buenos_Aires';

describe('agenda', () => {
  it('franja: Semana primero, luego días con Ayer/Hoy/Mañana', () => {
    const strip = dayStrip(NOW, AR, 2, 2);
    expect(strip.map((d) => d.label)).toEqual(['Semana', 'jue, 12 nov', 'Ayer', 'Hoy', 'Mañana', 'lun, 16 nov']);
    expect(strip[3]!.value).toBe('2026-11-14');
  });

  it('un día es de 00:00 a 24:00 en la zona elegida', () => {
    expect(agendaPeriod('2026-11-14', NOW, AR)).toEqual({ startUtc: '2026-11-14T03:00:00Z', endUtc: '2026-11-15T03:00:00Z' });
  });

  it('la semana va de lunes a domingo: entran los test y las carreras de días hábiles', () => {
    expect(agendaPeriod(WEEK, NOW, AR)).toEqual({ startUtc: '2026-11-09T03:00:00Z', endUtc: '2026-11-16T03:00:00Z' });
    // Un lunes muestra la semana que empieza (con el test de MotoGP del martes 1/12).
    expect(agendaPeriod(WEEK, '2026-11-30T16:00:00Z', AR)).toEqual({ startUtc: '2026-11-30T03:00:00Z', endUtc: '2026-12-07T03:00:00Z' });
  });

  it('por evento: lo ya corrido en la semana va después de lo que falta', () => {
    const series = scheduleFixture().series[0]!;
    const item = (eventId: string, startUtc: string, state: { finished?: boolean; live?: boolean } = {}): GridItem =>
      ({ session: { id: `${eventId}-${startUtc}`, eventId, startUtc }, event: { id: eventId }, series, live: !!state.live, finished: !!state.finished }) as GridItem;
    const cards = groupByEvent([
      item('test-martes', '2026-12-01T09:00:00Z', { finished: true }),
      item('carrera', '2026-12-04T09:00:00Z', { finished: true }),
      item('carrera', '2026-12-06T13:00:00Z'),
      item('en-vivo', '2026-12-05T13:00:00Z', { live: true }),
    ]);
    expect(cards.map((c) => c.key)).toEqual(['en-vivo', 'carrera', 'test-martes']);
  });

  it('"corre esta semana" cuenta los días hábiles, pero no los test', () => {
    const base = { tz: 'Europe/Madrid', dateStart: '2026-11-11', dateEnd: '2026-11-11' };
    const events = [
      { ...base, seriesId: 'miercoles' },
      { ...base, seriesId: 'solo-test', kind: 'test' as const },
      { ...base, seriesId: 'semana-que-viene', dateStart: '2026-11-17', dateEnd: '2026-11-18' },
    ];
    expect([...racingThisWeek(events, NOW, AR)]).toEqual(['miercoles']);
  });

  it('próximo evento y eventos disputados de una categoría', () => {
    const schedule = scheduleFixture();
    const tc = nextEventOf(schedule, 'tc', NOW)!;
    expect(tc.event.id).toBe('ev-tc-sannicolas');
    expect(tc.live).toBe(true);
    expect(tc.nextSession?.name).toBe('Clasificación');
    expect(nextEventOf(schedule, 'nascar-cup', NOW)?.nextSession).toBeUndefined();
    expect(pastEventsOf(schedule, 'tc', NOW).map((e) => e.id)).toEqual(['ev-tc-sannicolas']);
  });

  it('un evento que termina hoy con todas sus sesiones ya corridas no es el próximo', () => {
    const schedule = scheduleFixture();
    const tc = schedule.events.find((e) => e.id === 'ev-tc-sannicolas')!;
    const last = schedule.sessions.filter((s) => s.eventId === tc.id).sort((a, b) => b.endUtc.localeCompare(a.endUtc))[0]!;
    // Todavía es el día del evento, pero después de la última sesión.
    const after = new Date(Date.parse(last.endUtc) + 60_000).toISOString().replace('.000', '');
    expect(tc.dateEnd >= after.slice(0, 10)).toBe(true);
    expect(nextEventOf(schedule, 'tc', after)?.event.id).not.toBe('ev-tc-sannicolas');
    // Un minuto antes de terminar, sigue siendo el próximo (en vivo).
    const before = new Date(Date.parse(last.endUtc) - 60_000).toISOString().replace('.000', '');
    expect(nextEventOf(schedule, 'tc', before)?.event.id).toBe('ev-tc-sannicolas');
  });
});

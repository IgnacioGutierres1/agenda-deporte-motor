import { describe, expect, it } from 'vitest';
import { eventSeason, seasonEvents, type SeasonEvent } from '../src/seasons.ts';

const ev = (id: string, dateStart: string, round?: number, extra: Partial<SeasonEvent> = {}): SeasonEvent => ({
  id,
  seriesId: 's',
  dateStart,
  ...(round !== undefined ? { round } : {}),
  ...extra,
});
const ids = (events: SeasonEvent[], id: string) => seasonEvents(events, events.find((e) => e.id === id)!).map((e) => e.id);

describe('temporadas', () => {
  it('una fecha postergada que se corre después de otras no abre otra temporada (Super GT 2026)', () => {
    const superGt = [
      ev('r1', '2026-04-11', 1),
      ev('r2', '2026-05-03', 2),
      ev('r7', '2026-10-17', 7),
      ev('r3', '2026-11-06', 3),
      ev('n1', '2027-04-10', 1),
    ];
    expect(ids(superGt, 'r3')).toEqual(['r1', 'r2', 'r7', 'r3']);
    expect(ids(superGt, 'r1')).toEqual(['r1', 'r2', 'r7', 'r3']);
    expect(ids(superGt, 'n1')).toEqual(['n1']);
  });

  it('un número repetido en el mismo año tampoco (TC Mouras 2026 tiene dos "Fecha 7")', () => {
    const tcm = [ev('a', '2026-06-05', 6), ev('b', '2026-06-26', 7), ev('c', '2026-07-24', 7), ev('d', '2026-08-14', 8)];
    expect(ids(tcm, 'd')).toEqual(['a', 'b', 'c', 'd']);
  });

  it('temporadas que cruzan el año (Asian Le Mans): la siguiente empieza el mismo año que termina la anterior', () => {
    const alms = [
      ev('a1', '2026-11-13', 1),
      ev('a2', '2027-01-15', 2),
      ev('a3', '2027-02-19', 3),
      ev('b1', '2027-11-12', 1),
      ev('b2', '2028-01-14', 2),
    ];
    expect(ids(alms, 'a3')).toEqual(['a1', 'a2', 'a3']);
    expect(ids(alms, 'b1')).toEqual(['b1', 'b2']);
    expect(eventSeason(alms, alms[2]!)).toBe(2026);
    expect(eventSeason(alms, alms[4]!)).toBe(2027);
    // Aunque falte la primera fecha de la temporada anterior, la pausa larga separa las dos.
    expect(ids(alms.slice(1), 'b1')).toEqual(['b1', 'b2']);
  });

  it('sin números es el año calendario; los test y las otras categorías no cuentan', () => {
    const plain = [
      ev('x0', '2025-12-01'),
      ev('x1', '2026-03-01'),
      ev('t', '2026-03-10', undefined, { kind: 'test' }),
      ev('x2', '2026-04-01'),
      ev('otra', '2026-04-02', undefined, { seriesId: 'otra' }),
    ];
    expect(ids(plain, 'x2')).toEqual(['x1', 'x2']);
    expect(eventSeason(plain, plain[0]!)).toBe(2025);
  });
});

import { describe, expect, it } from 'vitest';
import { findFood, logEntry, parseDay, parseFoods, putFood, sugarToday, type SavedFood } from './foods';

const bar: SavedFood = { name: 'Granola bar', facts: { calories: 190, addedSugarsG: 8 }, isGrainProduct: true };
const yogurt: SavedFood = { name: 'Yogurt', facts: { totalSugarsG: 12 }, isGrainProduct: false };

describe('saved foods', () => {
  it('come back as they were saved', () => {
    expect(parseFoods(JSON.stringify([bar, yogurt]))).toEqual([bar, yogurt]);
  });

  it('drop damaged entries and values and keep the rest', () => {
    expect(parseFoods(null)).toEqual([]);
    expect(parseFoods('{not json')).toEqual([]);
    expect(parseFoods('{"name":"x"}')).toEqual([]);
    const raw = JSON.stringify([null, 5, { name: ' ', facts: {} }, { name: 'No facts' }, { name: 'Bar', facts: { calories: 'lots', addedSugarsG: -1, proteinG: 3, junk: 1 } }]);
    expect(parseFoods(raw)).toEqual([{ name: 'Bar', facts: { proteinG: 3 }, isGrainProduct: false }]);
  });

  it('are replaced in place by one with the same name, ignoring case', () => {
    const edited = { ...yogurt, name: 'YOGURT', facts: { addedSugarsG: 7 } };
    expect(putFood([bar, yogurt], edited)).toEqual([bar, edited]);
    expect(putFood([bar], yogurt)).toEqual([yogurt, bar]);
    expect(findFood([bar], ' granola BAR ')).toBe(bar);
  });
});

describe("today's sugar", () => {
  const day = 'Wed Dec 30 2026';

  it('adds up servings and typed-in sugar', () => {
    const entries = [logEntry('Granola bar', bar.facts, 1.5)!, logEntry('Yogurt', yogurt.facts, 1)!];
    expect(entries.map((e) => [e.sugarG, e.fromTotalSugars])).toEqual([[12, false], [12, true]]);
    expect(sugarToday({ day, entries, otherSugarG: 3 })).toBe(27);
    expect(sugarToday({ day, entries, otherSugarG: 3 }, entries[0]!.id)).toBe(15);
  });

  it('cannot count a food with no sugar value', () => {
    expect(logEntry('Mystery', { calories: 100 }, 1)).toBeNull();
  });

  it('is kept for the day and starts empty on the next', () => {
    const log = { day, entries: [logEntry('Granola bar', bar.facts, 1)!], otherSugarG: 4 };
    expect(parseDay(JSON.stringify(log), day)).toEqual(log);
    expect(parseDay(JSON.stringify(log), 'Thu Dec 31 2026')).toEqual({ day: 'Thu Dec 31 2026', entries: [], otherSugarG: 0 });
  });

  it('drops damaged entries', () => {
    const empty = { day, entries: [], otherSugarG: 0 };
    expect(parseDay('{not json', day)).toEqual(empty);
    expect(parseDay(JSON.stringify({ day, entries: [{ id: 'a', name: 'x', servings: 1, sugarG: null }], otherSugarG: -2 }), day)).toEqual(empty);
    expect(parseDay(JSON.stringify({ day, entries: 'none' }), day)).toEqual(empty);
  });
});

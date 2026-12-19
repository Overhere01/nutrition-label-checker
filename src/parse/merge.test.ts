import { describe, expect, it } from 'vitest';
import { mergeFieldSets } from './merge';
import type { ParsedField, ParsedFields } from './parser';

const read = (value: number, confidence = 0.9): ParsedField => ({ value, unit: 'g', confidence, raw: '', notes: [] });

describe('mergeFieldSets', () => {
  it('returns a single pass unchanged and nothing for no passes', () => {
    const one: ParsedFields = { proteinG: read(3) };
    expect(mergeFieldSets([one])).toBe(one);
    expect(mergeFieldSets([])).toEqual({});
  });

  it('keeps full confidence when every pass agrees', () => {
    const m = mergeFieldSets([{ proteinG: read(3, 0.9) }, { proteinG: read(3, 0.8) }, { proteinG: read(3, 0.7) }]);
    expect(m.proteinG!.value).toBe(3);
    expect(m.proteinG!.confidence).toBeCloseTo(0.9);
  });

  it('takes the majority over a more confident outlier', () => {
    const m = mergeFieldSets([{ totalFatG: read(8, 0.7) }, { totalFatG: read(8, 0.7) }, { totalFatG: read(3, 0.95) }]);
    expect(m.totalFatG!.value).toBe(8);
    expect(m.totalFatG!.notes.join()).toMatch(/other passes read 3 \(1\)/);
  });

  it('breaks ties by confidence and marks the disagreement', () => {
    const m = mergeFieldSets([{ sodiumMg: read(160, 0.6) }, { sodiumMg: read(1, 0.9) }]);
    expect(m.sodiumMg!.value).toBe(1);
    expect(m.sodiumMg!.confidence).toBeLessThan(0.8);
  });

  it('scales down a value only one pass found', () => {
    const m = mergeFieldSets([{ proteinG: read(3, 0.95) }, {}, {}]);
    expect(m.proteinG!.value).toBe(3);
    expect(m.proteinG!.confidence).toBeLessThan(0.8);
  });

  it('collects fields from every pass', () => {
    const m = mergeFieldSets([{ proteinG: read(3) }, { sodiumMg: read(160) }]);
    expect(Object.keys(m).sort()).toEqual(['proteinG', 'sodiumMg']);
  });
});

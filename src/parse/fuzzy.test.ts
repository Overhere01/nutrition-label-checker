import { describe, expect, it } from 'vitest';
import { editDistance, fuzzyFindAll, maxEditsFor } from './fuzzy';

describe('fuzzyFindAll', () => {
  it('finds exact matches', () => {
    expect(fuzzyFindAll('xxsodiumyy', 'sodium', 0)).toEqual([{ start: 2, end: 8, distance: 0 }]);
  });

  it('finds substitutions, insertions and deletions within the limit', () => {
    expect(fuzzyFindAll('sodlum', 'sodium', 1)[0]?.distance).toBe(1);
    expect(fuzzyFindAll('sodiuum', 'sodium', 1)[0]?.distance).toBe(1);
    expect(fuzzyFindAll('sodum', 'sodium', 1)[0]?.distance).toBe(1);
    expect(fuzzyFindAll('sdlum', 'sodium', 1)).toEqual([]);
  });

  it('returns every non-overlapping occurrence in order', () => {
    const hits = fuzzyFindAll('totalfatabctotalfat', 'totalfat', 0);
    expect(hits.map((h) => h.start)).toEqual([0, 11]);
  });

  it('allows more edits for longer labels', () => {
    expect([4, 6, 12, 17].map(maxEditsFor)).toEqual([0, 1, 2, 3]);
  });
});

describe('editDistance', () => {
  it('counts insertions, deletions and substitutions', () => {
    expect(editDistance('lessthan', 'lessthan')).toBe(0);
    expect(editDistance('lossthan', 'lessthan')).toBe(1);
    expect(editDistance('lossban', 'lessthan')).toBe(3);
    expect(editDistance('', 'abc')).toBe(3);
  });
});

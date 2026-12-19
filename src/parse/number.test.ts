import { describe, expect, it } from 'vitest';
import { parseOcrNumber } from './number';

describe('parseOcrNumber', () => {
  it.each([
    ['230', 230, 0],
    ['2.5', 2.5, 0],
    ['1,200', 1200, 0],
    ['2,000', 2000, 0],
    ['1,5', 1.5, 0],
    ['2/3', 2 / 3, 0],
    ['O', 0, 1],
    ['l0', 10, 1],
    ['1O', 10, 1],
    ['|2', 12, 1],
    ['2S', 25, 1],
    ['1B', 18, 1],
  ])('reads %s as %d with %d substitutions', (token, value, substitutions) => {
    const r = parseOcrNumber(token);
    expect(r).not.toBeNull();
    expect(r!.value).toBeCloseTo(value);
    expect(r!.substitutions).toBe(substitutions);
  });

  it.each(['', 'abc', 'S', 'B', '.', '1.2.3', '1/0', 'g'])('rejects %j', (token) => {
    expect(parseOcrNumber(token)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import { checkGrainRatio } from './grain';
import { cola, frostedCereal, oliveOil, plainGreekYogurt, whiteBread, wholeWheatBread } from './__fixtures__/labels';

describe('checkGrainRatio', () => {
  it('passes whole wheat bread (20 g carbs, 3 g fiber)', () => {
    const r = checkGrainRatio(wholeWheatBread, { isGrainProduct: true });
    expect(r.verdict).toBe('pass');
    expect(r.ratio).toBeCloseTo(6.67, 2);
  });

  it('fails white bread (13:1)', () => {
    const r = checkGrainRatio(whiteBread, { isGrainProduct: true });
    expect(r.verdict).toBe('fail');
    expect(r.ratio).toBe(13);
  });

  it('passes exactly 10:1 (the limit is inclusive)', () => {
    expect(checkGrainRatio({ totalCarbohydrateG: 40, dietaryFiberG: 4 }, { isGrainProduct: true }).verdict).toBe('pass');
    expect(checkGrainRatio({ totalCarbohydrateG: 41, dietaryFiberG: 4 }, { isGrainProduct: true }).verdict).toBe('fail');
  });

  it('passes frosted cereal on fiber alone (9.8:1), even though it is sugary', () => {
    expect(checkGrainRatio(frostedCereal, { isGrainProduct: true }).verdict).toBe('pass');
  });

  it('is not applicable to non-grain products, whatever the numbers', () => {
    for (const facts of [cola, plainGreekYogurt, oliveOil]) {
      const r = checkGrainRatio(facts, { isGrainProduct: false });
      expect(r.verdict).toBe('not_applicable');
      expect(r.ratio).toBeNull();
    }
  });

  it('fails a grain product with carbohydrate and zero fiber, without dividing by zero', () => {
    const r = checkGrainRatio({ totalCarbohydrateG: 22, dietaryFiberG: 0 }, { isGrainProduct: true });
    expect(r.verdict).toBe('fail');
    expect(r.ratio).toBeNull();
    expect(r.reason).toMatch(/no fiber/);
  });

  it('is not applicable with zero carbohydrate and zero fiber', () => {
    const r = checkGrainRatio({ totalCarbohydrateG: 0, dietaryFiberG: 0 }, { isGrainProduct: true });
    expect(r.verdict).toBe('not_applicable');
  });

  it('is unknown when fiber or carbohydrate is missing', () => {
    expect(checkGrainRatio({ totalCarbohydrateG: 20 }, { isGrainProduct: true }).verdict).toBe('unknown');
    expect(checkGrainRatio({ dietaryFiberG: 2 }, { isGrainProduct: true }).verdict).toBe('unknown');
  });

  it('handles fractional fiber ("less than 1 g" read as 0.5)', () => {
    const r = checkGrainRatio({ totalCarbohydrateG: 4, dietaryFiberG: 0.5 }, { isGrainProduct: true });
    expect(r.ratio).toBe(8);
    expect(r.verdict).toBe('pass');
  });

  it('accepts a custom ratio', () => {
    expect(checkGrainRatio(wholeWheatBread, { isGrainProduct: true, maxRatio: 5 }).verdict).toBe('fail');
  });
});

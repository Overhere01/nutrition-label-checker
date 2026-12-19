import { describe, expect, it } from 'vitest';
import { checkSugarBudget } from './sugar';
import { cola, frostedCereal, plainGreekYogurt, wholeWheatBread } from './__fixtures__/labels';

describe('checkSugarBudget', () => {
  it('passes a low added-sugar food with no per-meal flag', () => {
    const r = checkSugarBudget(wholeWheatBread);
    expect(r.verdict).toBe('pass');
    expect(r.basis).toBe('added_sugars');
    expect(r.mealSugarG).toBe(2);
    expect(r.budgetShare).toBeCloseTo(0.08);
    expect(r.remainingG).toBe(23);
    expect(r.perMealFlag).toBe(false);
  });

  it('flags a meal over 10 g but still within the daily budget', () => {
    const r = checkSugarBudget(frostedCereal);
    expect(r.verdict).toBe('pass');
    expect(r.perMealFlag).toBe(true);
    expect(r.remainingG).toBe(6);
  });

  it('does not flag exactly 10 g (flag is "more than")', () => {
    expect(checkSugarBudget({ addedSugarsG: 10 }).perMealFlag).toBe(false);
    expect(checkSugarBudget({ addedSugarsG: 10.5 }).perMealFlag).toBe(true);
  });

  it('fails a can of cola against a 25 g budget', () => {
    const r = checkSugarBudget(cola);
    expect(r.verdict).toBe('fail');
    expect(r.remainingG).toBe(-14);
    expect(r.reason).toMatch(/14 g over/);
  });

  it('uses Added Sugars, not Total Sugars, when both are present', () => {
    const r = checkSugarBudget(plainGreekYogurt);
    expect(r.basis).toBe('added_sugars');
    expect(r.mealSugarG).toBe(0);
  });

  it('falls back to Total Sugars when Added Sugars is missing (older labels)', () => {
    const r = checkSugarBudget({ totalSugarsG: 12 });
    expect(r.basis).toBe('total_sugars');
    expect(r.mealSugarG).toBe(12);
    expect(r.reason).toMatch(/added sugar not listed/);
  });

  it('is unknown with no sugar values', () => {
    const r = checkSugarBudget({});
    expect(r.verdict).toBe('unknown');
    expect(r.perMealFlag).toBe(false);
  });

  it('scales by servings eaten and counts sugar already eaten today', () => {
    const r = checkSugarBudget({ addedSugarsG: 6 }, { servingsEaten: 2, consumedTodayG: 15 });
    expect(r.mealSugarG).toBe(12);
    expect(r.perMealFlag).toBe(true);
    expect(r.remainingG).toBe(-2);
    expect(r.verdict).toBe('fail');
  });

  it('counts landing exactly on the budget as a pass', () => {
    expect(checkSugarBudget({ addedSugarsG: 25 }).verdict).toBe('pass');
  });

  it('accepts a custom budget (e.g. the 50 g FDA daily value)', () => {
    expect(checkSugarBudget(cola, { dailyBudgetG: 50 }).verdict).toBe('pass');
  });

  it('rejects a non-positive budget and negative servings', () => {
    expect(() => checkSugarBudget(cola, { dailyBudgetG: 0 })).toThrow(RangeError);
    expect(() => checkSugarBudget(cola, { servingsEaten: -1 })).toThrow(RangeError);
  });
});

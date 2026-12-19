import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, evaluate, trustOf } from './evaluate';

describe('evaluate', () => {
  const bread = { calories: 110, totalFatG: 1.5, totalCarbohydrateG: 22, dietaryFiberG: 5, totalSugarsG: 5, addedSugarsG: 5, proteinG: 5 };

  it('runs the grain check only for grain products', () => {
    expect(evaluate(bread, DEFAULT_SETTINGS).grain.verdict).toBe('not_applicable');
    const r = evaluate(bread, { ...DEFAULT_SETTINGS, isGrainProduct: true });
    expect(r.grain.verdict).toBe('pass');
    expect(r.grain.ratio).toBeCloseTo(4.4);
  });

  it('counts servings and sugar already eaten against the budget', () => {
    const r = evaluate(bread, { ...DEFAULT_SETTINGS, servingsEaten: 3, sugarEatenTodayG: 12 });
    expect(r.sugar.mealSugarG).toBe(15);
    expect(r.sugar.perMealFlag).toBe(true);
    expect(r.sugar.verdict).toBe('fail');
    expect(r.calories.calories).toBe(330);
  });

  it('survives nonsense settings typed into the form', () => {
    const r = evaluate(bread, { ...DEFAULT_SETTINGS, servingsEaten: -2, dailySugarBudgetG: 0, dailyCalories: 0 });
    expect(r.sugar.mealSugarG).toBe(0);
    expect(r.calories.dailyShare).toBe(0);
  });

  it('reports number problems', () => {
    expect(evaluate({ totalCarbohydrateG: 5, dietaryFiberG: 9 }, DEFAULT_SETTINGS).issues.map((i) => i.code)).toContain(
      'fiber_exceeds_carbohydrate',
    );
  });
});

describe('trustOf', () => {
  it('bands confidence the way the real-photo eval measured it', () => {
    expect(trustOf(0.95)).toBe('high');
    expect(trustOf(0.7)).toBe('check');
    expect(trustOf(0.3)).toBe('low');
  });
});

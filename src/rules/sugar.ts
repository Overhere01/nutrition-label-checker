import type { NutritionFacts, Verdict } from './types';

export interface SugarBudgetOptions {
  /** Daily added-sugar budget in grams. Default 25 g (AHA limit for women; 36 g for men; FDA DV is 50 g). */
  dailyBudgetG?: number;
  /** Flag a single meal at more than this many grams of added sugar. Default 10 g. */
  perMealFlagG?: number;
  /** Servings eaten in this meal. Default 1. */
  servingsEaten?: number;
  /** Added sugar already eaten today, in grams. Default 0. */
  consumedTodayG?: number;
}

export interface SugarBudgetResult {
  verdict: Verdict;
  /**
   * Which label line the grams came from. When Added Sugars is missing, Total
   * Sugars is used as an upper bound (it includes natural sugars, so it overstates).
   */
  basis: 'added_sugars' | 'total_sugars' | null;
  /** Grams of sugar in this meal (per serving × servings eaten). */
  mealSugarG: number | null;
  /** This meal's share of the daily budget, 0..∞ (1 = the whole budget). */
  budgetShare: number | null;
  /** Grams left in today's budget after this meal; negative when over. */
  remainingG: number | null;
  /** True when this meal alone is over the per-meal flag. */
  perMealFlag: boolean;
  reason: string;
}

/**
 * Added sugar against a daily budget. Verdict is `fail` when today's total
 * (including this meal) goes over the budget; the 10 g per-meal flag is
 * reported separately so a caller can warn without failing.
 */
export function checkSugarBudget(
  facts: Pick<NutritionFacts, 'addedSugarsG' | 'totalSugarsG'>,
  options: SugarBudgetOptions = {},
): SugarBudgetResult {
  const budget = options.dailyBudgetG ?? 25;
  const flagAt = options.perMealFlagG ?? 10;
  const servings = options.servingsEaten ?? 1;
  const consumed = options.consumedTodayG ?? 0;

  if (budget <= 0) throw new RangeError('dailyBudgetG must be positive');
  if (servings < 0) throw new RangeError('servingsEaten must not be negative');

  let basis: SugarBudgetResult['basis'];
  let perServing: number;
  if (facts.addedSugarsG !== undefined) {
    basis = 'added_sugars';
    perServing = facts.addedSugarsG;
  } else if (facts.totalSugarsG !== undefined) {
    basis = 'total_sugars';
    perServing = facts.totalSugarsG;
  } else {
    return {
      verdict: 'unknown',
      basis: null,
      mealSugarG: null,
      budgetShare: null,
      remainingG: null,
      perMealFlag: false,
      reason: 'No sugar values on the label.',
    };
  }

  const meal = perServing * servings;
  const remaining = budget - consumed - meal;
  const perMealFlag = meal > flagAt;
  const over = remaining < 0;
  const label = basis === 'added_sugars' ? 'added sugar' : 'total sugar (added sugar not listed)';
  const parts = [`${round1(meal)} g ${label}, ${Math.round((meal / budget) * 100)}% of a ${budget} g daily budget`];
  if (perMealFlag) parts.push(`over ${flagAt} g for one meal`);
  if (over) parts.push(`${round1(-remaining)} g over today's budget`);

  return {
    verdict: over ? 'fail' : 'pass',
    basis,
    mealSugarG: meal,
    budgetShare: meal / budget,
    remainingG: remaining,
    perMealFlag,
    reason: parts.join('; ') + '.',
  };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

import type { NutritionFacts, Verdict } from './types';

export interface GrainCheckOptions {
  /** The rule only means something for grain products (bread, cereal, pasta, crackers). */
  isGrainProduct: boolean;
  /** Maximum grams of total carbohydrate per gram of fiber. Default 10. */
  maxRatio?: number;
}

export interface GrainCheckResult {
  verdict: Verdict;
  /** Carbohydrate grams per gram of fiber; null when it can't be computed (no carbs, no fiber, missing data). */
  ratio: number | null;
  reason: string;
}

/**
 * The 10:1 rule: a grain product with at most 10 g of total carbohydrate per
 * 1 g of dietary fiber is a reasonable whole-grain choice.
 */
export function checkGrainRatio(
  facts: Pick<NutritionFacts, 'totalCarbohydrateG' | 'dietaryFiberG'>,
  options: GrainCheckOptions,
): GrainCheckResult {
  const maxRatio = options.maxRatio ?? 10;
  if (!options.isGrainProduct) {
    return { verdict: 'not_applicable', ratio: null, reason: 'Not a grain product.' };
  }
  const carbs = facts.totalCarbohydrateG;
  const fiber = facts.dietaryFiberG;
  if (carbs === undefined || fiber === undefined) {
    return {
      verdict: 'unknown',
      ratio: null,
      reason: 'Total carbohydrate and dietary fiber are both needed.',
    };
  }
  if (carbs <= 0) {
    return { verdict: 'not_applicable', ratio: null, reason: 'No carbohydrate to compare with fiber.' };
  }
  if (fiber <= 0) {
    return {
      verdict: 'fail',
      ratio: null,
      reason: `${fmt(carbs)} g carbohydrate with no fiber.`,
    };
  }
  const ratio = carbs / fiber;
  const pass = ratio <= maxRatio;
  return {
    verdict: pass ? 'pass' : 'fail',
    ratio,
    reason: `${fmt(ratio)}:1 carbohydrate to fiber (${pass ? 'within' : 'over'} ${maxRatio}:1).`,
  };
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

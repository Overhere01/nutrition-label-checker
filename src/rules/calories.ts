import type { NutritionFacts } from './types';

export interface CalorieShareOptions {
  /** Daily calorie target. Default 2000, the reference used for %DV on US labels. */
  dailyCalories?: number;
  /** Servings eaten. Default 1. */
  servingsEaten?: number;
}

export interface CalorieShareResult {
  /** Calories eaten (per serving × servings), or null when calories are missing. */
  calories: number | null;
  /** Share of the daily target, 0..∞. */
  dailyShare: number | null;
  /**
   * Share of this food's calories from fat, carbohydrate and protein, by the
   * Atwater factors (9/4/4 kcal per g). Null unless all three are present and
   * at least one is above zero. Shares sum to 1.
   */
  macroShares: { fat: number; carbohydrate: number; protein: number } | null;
  /** Share of label calories from added sugar (4 kcal/g). Null when either is missing or calories are 0. */
  addedSugarCalorieShare: number | null;
  /** Protein density: grams of protein per 100 label calories. Null when either is missing or calories are 0. */
  proteinPer100Calories: number | null;
}

export function calorieShare(
  facts: Pick<NutritionFacts, 'calories' | 'totalFatG' | 'totalCarbohydrateG' | 'proteinG' | 'addedSugarsG'>,
  options: CalorieShareOptions = {},
): CalorieShareResult {
  const target = options.dailyCalories ?? 2000;
  const servings = options.servingsEaten ?? 1;
  if (target <= 0) throw new RangeError('dailyCalories must be positive');
  if (servings < 0) throw new RangeError('servingsEaten must not be negative');

  const eaten = facts.calories === undefined ? null : facts.calories * servings;

  let macroShares: CalorieShareResult['macroShares'] = null;
  const { totalFatG: f, totalCarbohydrateG: c, proteinG: p } = facts;
  if (f !== undefined && c !== undefined && p !== undefined) {
    const fat = f * 9;
    const carb = c * 4;
    const protein = p * 4;
    const total = fat + carb + protein;
    if (total > 0) {
      macroShares = { fat: fat / total, carbohydrate: carb / total, protein: protein / total };
    }
  }

  const addedSugarCalorieShare =
    facts.addedSugarsG !== undefined && facts.calories !== undefined && facts.calories > 0
      ? (facts.addedSugarsG * 4) / facts.calories
      : null;

  const proteinPer100Calories =
    p !== undefined && facts.calories !== undefined && facts.calories > 0 ? (p * 100) / facts.calories : null;

  return {
    calories: eaten,
    dailyShare: eaten === null ? null : eaten / target,
    macroShares,
    addedSugarCalorieShare,
    proteinPer100Calories,
  };
}

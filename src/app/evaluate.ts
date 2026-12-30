import {
  calorieShare,
  checkGrainRatio,
  checkNumbers,
  checkSugarBudget,
  type CalorieShareResult,
  type GrainCheckResult,
  type NutritionFacts,
  type SanityIssue,
  type SugarBudgetResult,
} from '../rules';

/** What the person tells the app; the label can't say these. */
export interface Settings {
  /** Bread, cereal, pasta, crackers: the 10:1 check only applies to grain products. */
  isGrainProduct: boolean;
  /** Daily added-sugar budget, grams. */
  dailySugarBudgetG: number;
  /** Added sugar already eaten today, grams: from today's log (foods.ts), not a saved setting. */
  sugarEatenTodayG: number;
  /** Servings in this meal. */
  servingsEaten: number;
  /** Daily calorie target. */
  dailyCalories: number;
}

export const DEFAULT_SETTINGS: Settings = {
  isGrainProduct: false,
  dailySugarBudgetG: 25,
  sugarEatenTodayG: 0,
  servingsEaten: 1,
  dailyCalories: 2000,
};

export interface Evaluation {
  grain: GrainCheckResult;
  sugar: SugarBudgetResult;
  calories: CalorieShareResult;
  issues: SanityIssue[];
}

/** Runs every rule on the values as they stand (read from the photo, then corrected by the person). */
export function evaluate(facts: NutritionFacts, settings: Settings): Evaluation {
  const servingsEaten = Math.max(0, settings.servingsEaten);
  return {
    grain: checkGrainRatio(facts, { isGrainProduct: settings.isGrainProduct }),
    sugar: checkSugarBudget(facts, {
      dailyBudgetG: Math.max(1, settings.dailySugarBudgetG),
      consumedTodayG: Math.max(0, settings.sugarEatenTodayG),
      servingsEaten,
    }),
    calories: calorieShare(facts, { dailyCalories: Math.max(1, settings.dailyCalories), servingsEaten }),
    issues: checkNumbers(facts),
  };
}

/** The values can't tell a grain product from any other, so the app asks; these are the examples it shows. */
export const GRAIN_EXAMPLES = 'bread, cereal, pasta, crackers, rice, oats, tortillas';

/** How sure the app is about a value read from the photo, for display. */
export type Trust = 'high' | 'check' | 'low';

/**
 * Bands from the real-photo eval (docs/decisions.md): at 0.9+ reads were right 100% of the time,
 * 0.6-0.9 about 96%, below 0.6 about 57%.
 */
export function trustOf(confidence: number): Trust {
  if (confidence >= 0.9) return 'high';
  if (confidence >= 0.6) return 'check';
  return 'low';
}

import type { NutrientField, NutritionFacts } from './types';

export type SanitySeverity = 'error' | 'warning';

export interface SanityIssue {
  code: SanityCode;
  /** error: the numbers can't all be right (likely an OCR or parse mistake). warning: unusual but possible. */
  severity: SanitySeverity;
  fields: NutrientField[];
  message: string;
}

export type SanityCode =
  | 'not_finite'
  | 'negative'
  | 'fiber_exceeds_carbohydrate'
  | 'sugars_exceed_carbohydrate'
  | 'fiber_plus_sugars_exceed_carbohydrate'
  | 'added_exceeds_total_sugars'
  | 'fat_parts_exceed_total_fat'
  | 'macros_exceed_serving_size'
  | 'calories_exceed_energy_density'
  | 'calories_mismatch_macros'
  | 'calories_not_rounded'
  | 'servings_not_positive'
  | 'sodium_implausible'
  | 'cholesterol_implausible';

/**
 * Slack for label rounding. FDA rounding: fat to 0.5 g under 5 g (1 g above),
 * carbohydrate/fiber/sugars/protein to 1 g, "less than 1 g" allowed. So a
 * printed gram value can be up to about 0.5 g away from the true one.
 */
const GRAM_ROUNDING = 0.5;
/** Calories round to 5 kcal up to 50 and to 10 kcal above. */
const CALORIE_ROUNDING = 10;
/** FDA lets declared calories be off by 20% before a product is misbranded. */
const CALORIE_TOLERANCE = 0.2;

/**
 * Checks that the numbers on a panel can all be true at once. Each check runs
 * only when its fields are present; an empty array means nothing looked wrong.
 */
export function checkNumbers(facts: NutritionFacts): SanityIssue[] {
  const issues: SanityIssue[] = [];
  const add = (code: SanityCode, severity: SanitySeverity, fields: NutrientField[], message: string) =>
    issues.push({ code, severity, fields, message });

  const entries = Object.entries(facts) as [NutrientField, number | undefined][];
  const bad = new Set<NutrientField>();
  for (const [field, value] of entries) {
    if (value === undefined) continue;
    if (!Number.isFinite(value)) {
      add('not_finite', 'error', [field], `${field} is not a number.`);
      bad.add(field);
    } else if (value < 0) {
      add('negative', 'error', [field], `${field} is negative (${value}).`);
      bad.add(field);
    }
  }
  // Skip relational checks on fields that are already known to be broken.
  const v = (field: NutrientField): number | undefined => (bad.has(field) ? undefined : facts[field]);

  const carbs = v('totalCarbohydrateG');
  const fiber = v('dietaryFiberG');
  const sugars = v('totalSugarsG');
  const added = v('addedSugarsG');
  const fat = v('totalFatG');
  const sat = v('saturatedFatG');
  const trans = v('transFatG');
  const protein = v('proteinG');
  const calories = v('calories');
  const serving = v('servingSizeGrams');

  if (carbs !== undefined && fiber !== undefined && fiber > carbs + GRAM_ROUNDING) {
    add('fiber_exceeds_carbohydrate', 'error', ['dietaryFiberG', 'totalCarbohydrateG'],
      `Dietary fiber (${fiber} g) is more than total carbohydrate (${carbs} g).`);
  }
  if (carbs !== undefined && sugars !== undefined && sugars > carbs + GRAM_ROUNDING) {
    add('sugars_exceed_carbohydrate', 'error', ['totalSugarsG', 'totalCarbohydrateG'],
      `Total sugars (${sugars} g) are more than total carbohydrate (${carbs} g).`);
  }
  if (
    carbs !== undefined && fiber !== undefined && sugars !== undefined &&
    fiber <= carbs + GRAM_ROUNDING && sugars <= carbs + GRAM_ROUNDING &&
    fiber + sugars > carbs + 2 * GRAM_ROUNDING
  ) {
    add('fiber_plus_sugars_exceed_carbohydrate', 'warning', ['dietaryFiberG', 'totalSugarsG', 'totalCarbohydrateG'],
      `Fiber plus sugars (${fiber + sugars} g) are more than total carbohydrate (${carbs} g).`);
  }
  if (sugars !== undefined && added !== undefined && added > sugars + GRAM_ROUNDING) {
    add('added_exceeds_total_sugars', 'error', ['addedSugarsG', 'totalSugarsG'],
      `Added sugars (${added} g) are more than total sugars (${sugars} g).`);
  }
  if (fat !== undefined && (sat !== undefined || trans !== undefined)) {
    const parts = (sat ?? 0) + (trans ?? 0);
    if (parts > fat + GRAM_ROUNDING) {
      add('fat_parts_exceed_total_fat', 'error', ['saturatedFatG', 'transFatG', 'totalFatG'],
        `Saturated plus trans fat (${parts} g) is more than total fat (${fat} g).`);
    }
  }
  if (serving !== undefined && serving > 0) {
    const grams = (fat ?? 0) + (carbs ?? 0) + (protein ?? 0);
    if (grams > serving + 3 * GRAM_ROUNDING) {
      add('macros_exceed_serving_size', 'error', ['totalFatG', 'totalCarbohydrateG', 'proteinG', 'servingSizeGrams'],
        `Fat, carbohydrate and protein add up to ${grams} g, more than the ${serving} g serving.`);
    }
    // Pure fat is 9 kcal/g; nothing on a label is denser.
    if (calories !== undefined && calories > serving * 9 * (1 + CALORIE_TOLERANCE) + CALORIE_ROUNDING) {
      add('calories_exceed_energy_density', 'error', ['calories', 'servingSizeGrams'],
        `${calories} kcal is more than a ${serving} g serving can hold (max about ${Math.round(serving * 9)} kcal).`);
    }
  }
  if (calories !== undefined && fat !== undefined && carbs !== undefined && protein !== undefined) {
    // Fiber may count as 0-4 kcal/g depending on the method, so take it out of the low end.
    const low = 9 * Math.max(0, fat - GRAM_ROUNDING) +
      4 * Math.max(0, carbs - GRAM_ROUNDING - (fiber ?? 0)) +
      4 * Math.max(0, protein - GRAM_ROUNDING);
    const high = 9 * (fat + GRAM_ROUNDING) + 4 * (carbs + GRAM_ROUNDING) + 4 * (protein + GRAM_ROUNDING);
    const min = low * (1 - CALORIE_TOLERANCE) - CALORIE_ROUNDING;
    const max = high * (1 + CALORIE_TOLERANCE) + CALORIE_ROUNDING;
    if (calories < min || calories > max) {
      add('calories_mismatch_macros', 'warning', ['calories', 'totalFatG', 'totalCarbohydrateG', 'proteinG'],
        `${calories} kcal doesn't match fat, carbohydrate and protein (expected about ${Math.round(low)}-${Math.round(high)} kcal).`);
    }
  }
  // FDA rounding: under 5 kcal prints 0, up to 50 kcal in 5 kcal steps, above that in 10 kcal steps.
  // Any other number (like 1 or 113) can't be on a compliant label, so it is almost surely a misread.
  if (calories !== undefined && !isLabelCalorieValue(calories)) {
    add('calories_not_rounded', 'error', ['calories'],
      `${calories} kcal isn't a value a US label can print (0, steps of 5 up to 50, then steps of 10).`);
  }
  const servings = v('servingsPerContainer');
  if (servings !== undefined && servings <= 0) {
    add('servings_not_positive', 'error', ['servingsPerContainer'], 'Servings per container must be more than 0.');
  }
  const sodium = v('sodiumMg');
  if (sodium !== undefined && sodium > 5000) {
    add('sodium_implausible', 'warning', ['sodiumMg'],
      `${sodium} mg sodium in one serving is more than twice the daily value; check for a misread.`);
  }
  const cholesterol = v('cholesterolMg');
  if (cholesterol !== undefined && cholesterol > 1000) {
    add('cholesterol_implausible', 'warning', ['cholesterolMg'],
      `${cholesterol} mg cholesterol in one serving is unusually high; check for a misread.`);
  }
  return issues;
}

export function isLabelCalorieValue(kcal: number): boolean {
  if (!Number.isInteger(kcal)) return false;
  if (kcal === 0) return true;
  if (kcal < 5) return false;
  return kcal <= 50 ? kcal % 5 === 0 : kcal % 10 === 0;
}

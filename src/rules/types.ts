/**
 * Values as printed on a US Nutrition Facts panel, per serving.
 * Every field is optional except where a rule needs it: a parser may not find
 * all of them, and rules report `unknown` rather than guess.
 */
export interface NutritionFacts {
  servingSizeGrams?: number | undefined;
  servingsPerContainer?: number | undefined;
  calories?: number | undefined;
  totalFatG?: number | undefined;
  saturatedFatG?: number | undefined;
  transFatG?: number | undefined;
  cholesterolMg?: number | undefined;
  sodiumMg?: number | undefined;
  totalCarbohydrateG?: number | undefined;
  dietaryFiberG?: number | undefined;
  totalSugarsG?: number | undefined;
  addedSugarsG?: number | undefined;
  proteinG?: number | undefined;
}

export type NutrientField = keyof NutritionFacts;

/** pass/fail: the rule ran. not_applicable: the rule does not apply. unknown: inputs missing. */
export type Verdict = 'pass' | 'fail' | 'not_applicable' | 'unknown';

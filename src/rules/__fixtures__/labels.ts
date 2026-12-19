import type { NutritionFacts } from '../types';

/** Typical values for real product types (rounded as a label would print them). */
export const wholeWheatBread: NutritionFacts = {
  servingSizeGrams: 43, servingsPerContainer: 16, calories: 110,
  totalFatG: 1.5, saturatedFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 170,
  totalCarbohydrateG: 20, dietaryFiberG: 3, totalSugarsG: 3, addedSugarsG: 2, proteinG: 5,
};

export const whiteBread: NutritionFacts = {
  servingSizeGrams: 25, servingsPerContainer: 22, calories: 70,
  totalFatG: 1, saturatedFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 130,
  totalCarbohydrateG: 13, dietaryFiberG: 1, totalSugarsG: 1, addedSugarsG: 1, proteinG: 2,
};

export const frostedCereal: NutritionFacts = {
  servingSizeGrams: 55, servingsPerContainer: 8, calories: 210,
  totalFatG: 1, saturatedFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 10,
  totalCarbohydrateG: 49, dietaryFiberG: 5, totalSugarsG: 19, addedSugarsG: 19, proteinG: 4,
};

export const cola: NutritionFacts = {
  servingSizeGrams: 355, servingsPerContainer: 1, calories: 140,
  totalFatG: 0, sodiumMg: 45, totalCarbohydrateG: 39, dietaryFiberG: 0,
  totalSugarsG: 39, addedSugarsG: 39, proteinG: 0,
};

export const plainGreekYogurt: NutritionFacts = {
  servingSizeGrams: 170, servingsPerContainer: 1, calories: 90,
  totalFatG: 0, saturatedFatG: 0, transFatG: 0, cholesterolMg: 10, sodiumMg: 60,
  totalCarbohydrateG: 5, dietaryFiberG: 0, totalSugarsG: 4, addedSugarsG: 0, proteinG: 16,
};

export const oliveOil: NutritionFacts = {
  servingSizeGrams: 14, servingsPerContainer: 34, calories: 120,
  totalFatG: 14, saturatedFatG: 2, transFatG: 0, cholesterolMg: 0, sodiumMg: 0,
  totalCarbohydrateG: 0, dietaryFiberG: 0, totalSugarsG: 0, addedSugarsG: 0, proteinG: 0,
};

import type { PanelSpec } from './panel';

/** Known panels for samples and tests. Values are typical for each product type. */
export const PANELS = {
  cereal: {
    servingsPerContainer: 8, servingSizeText: '2/3 cup', servingSizeGrams: 55, calories: 230,
    totalFatG: 8, saturatedFatG: 1, transFatG: 0, cholesterolMg: 0, sodiumMg: 160,
    totalCarbohydrateG: 37, dietaryFiberG: 4, totalSugarsG: 12, addedSugarsG: 10, proteinG: 3,
    micronutrients: [
      { name: 'Vitamin D', amount: '2mcg', percentDailyValue: 10 },
      { name: 'Calcium', amount: '260mg', percentDailyValue: 20 },
      { name: 'Iron', amount: '8mg', percentDailyValue: 45 },
      { name: 'Potassium', amount: '240mg', percentDailyValue: 6 },
    ],
  },
  wholeWheatBread: {
    servingsPerContainer: 16, servingSizeText: '1 slice', servingSizeGrams: 43, calories: 110,
    totalFatG: 1.5, saturatedFatG: 0, transFatG: 0, cholesterolMg: 0, sodiumMg: 170,
    totalCarbohydrateG: 20, dietaryFiberG: 3, totalSugarsG: 3, addedSugarsG: 2, proteinG: 5,
  },
  greekYogurt: {
    servingsPerContainer: 1, servingSizeText: '1 container', servingSizeGrams: 170, calories: 90,
    totalFatG: 0, saturatedFatG: 0, transFatG: 0, cholesterolMg: 10, sodiumMg: 60,
    totalCarbohydrateG: 5, dietaryFiberG: 0, totalSugarsG: 4, addedSugarsG: 0, proteinG: 16,
    micronutrients: [{ name: 'Calcium', amount: '190mg', percentDailyValue: 15 }],
  },
  granolaBar: {
    servingsPerContainer: 6, servingSizeText: '1 bar', servingSizeGrams: 35, calories: 140,
    totalFatG: 4.5, saturatedFatG: 0.5, transFatG: 0, cholesterolMg: 0, sodiumMg: 95,
    totalCarbohydrateG: 24, dietaryFiberG: 0.5, totalSugarsG: 11, addedSugarsG: 10, proteinG: 2,
  },
} satisfies Record<string, PanelSpec>;

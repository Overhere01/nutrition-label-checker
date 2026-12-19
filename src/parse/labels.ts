import type { NutrientField } from '../rules/types';

export type Unit = 'g' | 'mg' | 'kcal' | 'count';

export interface FieldSpec {
  field: NutrientField;
  /** Label spellings, letters only, lowercase. The first is the canonical one. */
  aliases: string[];
  unit: Unit;
  /** FDA Daily Value (2016 rule) in the field's unit, used to cross-check against the printed %DV. */
  dailyValue?: number;
}

/**
 * Label lines that look like a field but aren't one. They are matched first so
 * that "Polyunsaturated Fat" isn't read as "Saturated Fat", "Sugar Alcohol" as
 * "Sugars", and so on.
 */
export const DECOYS: string[] = [
  'polyunsaturatedfat',
  'monounsaturatedfat',
  'caloriesfromfat',
  'sugaralcohol',
  'solublefiber',
  'insolublefiber',
  'percentdailyvalue',
  'dailyvalue',
  'caloriespergram',
];

/** Fields in matching order: more specific labels first so they claim their text before shorter ones. */
export const FIELDS: FieldSpec[] = [
  { field: 'addedSugarsG', aliases: ['addedsugars', 'addedsugar'], unit: 'g', dailyValue: 50 },
  { field: 'totalSugarsG', aliases: ['totalsugars', 'sugars'], unit: 'g' },
  { field: 'saturatedFatG', aliases: ['saturatedfat', 'satfat', 'saturatedsatures'], unit: 'g', dailyValue: 20 },
  { field: 'transFatG', aliases: ['transfat', 'transtrans'], unit: 'g' },
  { field: 'totalFatG', aliases: ['totalfat', 'fatlipides'], unit: 'g', dailyValue: 78 },
  { field: 'dietaryFiberG', aliases: ['dietaryfiber', 'dietaryfibre', 'fiber', 'fibre'], unit: 'g', dailyValue: 28 },
  { field: 'totalCarbohydrateG', aliases: ['totalcarbohydrate', 'totalcarbohydrates', 'totalcarb', 'carbohydrateglucides'], unit: 'g', dailyValue: 275 },
  { field: 'cholesterolMg', aliases: ['cholesterol', 'cholest'], unit: 'mg', dailyValue: 300 },
  { field: 'sodiumMg', aliases: ['sodium'], unit: 'mg', dailyValue: 2300 },
  { field: 'proteinG', aliases: ['protein'], unit: 'g', dailyValue: 50 },
  { field: 'calories', aliases: ['calories'], unit: 'kcal' },
  { field: 'servingsPerContainer', aliases: ['servingspercontainer', 'servingsperpackage'], unit: 'count' },
  { field: 'servingSizeGrams', aliases: ['servingsize', 'servsize'], unit: 'g' },
];

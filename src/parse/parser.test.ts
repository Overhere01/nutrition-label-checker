import { describe, expect, it } from 'vitest';
import { parseNutritionFacts, readFields } from './parser';
import { cleanCereal, messyCereal, oldFormatCrackers } from './__fixtures__/texts';
import type { NutritionFacts } from '../rules/types';

const cerealFacts: NutritionFacts = {
  servingsPerContainer: 8,
  servingSizeGrams: 55,
  calories: 230,
  totalFatG: 8,
  saturatedFatG: 1,
  transFatG: 0,
  cholesterolMg: 0,
  sodiumMg: 160,
  totalCarbohydrateG: 37,
  dietaryFiberG: 4,
  totalSugarsG: 12,
  addedSugarsG: 10,
  proteinG: 3,
};

describe('parseNutritionFacts: typed labels', () => {
  it('reads every field of a clean 2016-format label', () => {
    const r = parseNutritionFacts(cleanCereal);
    expect(r.facts).toEqual(cerealFacts);
    expect(r.missing).toEqual([]);
    expect(r.issues).toEqual([]);
    for (const f of Object.values(r.fields)) expect(f.confidence).toBeGreaterThanOrEqual(0.9);
  });

  it('records the printed %DV and units', () => {
    const r = parseNutritionFacts(cleanCereal);
    expect(r.fields.sodiumMg).toMatchObject({ value: 160, unit: 'mg', percentDailyValue: 7 });
    expect(r.fields.addedSugarsG).toMatchObject({ value: 10, percentDailyValue: 20 });
    expect(r.fields.calories?.unit).toBe('kcal');
  });

  it('keeps the source text for each field', () => {
    const r = parseNutritionFacts(cleanCereal);
    expect(r.fields.totalFatG?.raw).toBe('Total Fat 8g 10%');
    expect(r.fields.addedSugarsG?.raw).toBe('10g Added Sugars');
  });

  it('reads a pre-2016 label and ignores the footer table and decoy lines', () => {
    const r = parseNutritionFacts(oldFormatCrackers);
    expect(r.facts).toEqual({
      servingSizeGrams: 16,
      servingsPerContainer: 15,
      calories: 70,
      totalFatG: 2.5,
      saturatedFatG: 0,
      transFatG: 0,
      cholesterolMg: 0,
      sodiumMg: 140,
      totalCarbohydrateG: 11,
      dietaryFiberG: 0.5,
      totalSugarsG: 2,
      proteinG: 1,
    });
    expect(r.missing).toEqual(['addedSugarsG']);
  });

  it('records "less than 1g" as 0.5 with a note', () => {
    const fiber = parseNutritionFacts(oldFormatCrackers).fields.dietaryFiberG!;
    expect(fiber.value).toBe(0.5);
    expect(fiber.notes.join()).toMatch(/less than 1/);
  });

  it('reads all-caps labels', () => {
    const r = parseNutritionFacts('TOTAL FAT 8G 10%\nSODIUM 1,200MG 52%\nTOTAL SUGARS 12G\nINCLUDES 10G ADDED SUGARS 20%');
    expect(r.facts).toEqual({ totalFatG: 8, sodiumMg: 1200, totalSugarsG: 12, addedSugarsG: 10 });
  });

  it('does not read Sugar Alcohol as Sugars, or Polyunsaturated Fat as Saturated Fat', () => {
    const r = parseNutritionFacts('Total Carbohydrate 20g\nSugar Alcohol 9g\nPolyunsaturated Fat 3g');
    expect(r.facts).toEqual({ totalCarbohydrateG: 20 });
  });

  it('returns nothing for empty or unrelated text', () => {
    for (const text of ['', '   ', 'Ingredients: whole grain oats, sugar, salt.']) {
      const r = parseNutritionFacts(text);
      expect(r.facts).toEqual({});
      expect(r.missing).toHaveLength(13);
    }
  });
});

describe('parseNutritionFacts: messy OCR', () => {
  it('recovers every value from OCR-style noise', () => {
    expect(parseNutritionFacts(messyCereal).facts).toEqual(cerealFacts);
  });

  it('gives lower confidence to fields it had to repair', () => {
    const clean = parseNutritionFacts(cleanCereal).fields;
    const messy = parseNutritionFacts(messyCereal).fields;
    for (const f of ['servingSizeGrams', 'cholesterolMg', 'sodiumMg', 'totalCarbohydrateG', 'proteinG'] as const) {
      expect(messy[f]!.confidence).toBeLessThan(clean[f]!.confidence);
      expect(messy[f]!.notes.length).toBeGreaterThan(0);
    }
  });

  it('handles text with every line break lost', () => {
    const r = parseNutritionFacts(cleanCereal.replace(/\s+/g, ' '));
    expect(r.facts).toEqual(cerealFacts);
  });

  it('handles lost spaces between label and value', () => {
    const r = parseNutritionFacts('TotalFat8g10% Sodium160mg7% TotalCarbohydrate37g13% Protein3g');
    expect(r.facts).toEqual({ totalFatG: 8, sodiumMg: 160, totalCarbohydrateG: 37, proteinG: 3 });
  });

  it('handles a label split across lines (Carbo-\\nhydrate)', () => {
    expect(parseNutritionFacts('Total Carbo-\nhydrate 37g 13%').facts.totalCarbohydrateG).toBe(37);
  });

  it('reads a trailing "9" as "g" when there is no unit', () => {
    const f = parseNutritionFacts('Total Fat 89').fields.totalFatG!;
    expect(f.value).toBe(8);
    expect(f.confidence).toBeLessThan(0.8);
  });

  it('uses the %DV to decide whether a trailing "9" was the unit', () => {
    // 10% of 78 g ≈ 8 g, so "89" was "8g".
    expect(parseNutritionFacts('Total Fat 89 10%').facts.totalFatG).toBe(8);
    // 14% of 275 g ≈ 39 g, so "39" was 39 with the unit lost.
    expect(parseNutritionFacts('Total Carbohydrate 39 14%').facts.totalCarbohydrateG).toBe(39);
  });

  it('estimates the amount from the %DV when only the %DV survived', () => {
    const f = parseNutritionFacts('Total Fat 10%\nSodium 160mg 7%').fields.totalFatG!;
    expect(f.value).toBe(7.8);
    expect(f.confidence).toBeLessThan(0.5);
  });

  it('does not mistake an amount for a %DV when the "% Daily Value" heading shares its line', () => {
    const f = parseNutritionFacts('Calories 110\nTotal Fat 1.5g % Daily Value*\nSaturated Fat 0g 0%').fields.totalFatG!;
    expect(f.value).toBe(1.5);
    expect(f.confidence).toBeGreaterThan(0.9);
  });

  it('lowers confidence when the value disagrees with its %DV', () => {
    const f = parseNutritionFacts('Sodium 1600mg 7%').fields.sodiumMg!;
    expect(f.value).toBe(1600);
    expect(f.confidence).toBeLessThan(0.75);
    expect(f.notes.join()).toMatch(/%DV 7% implies/);
  });

  it('lowers confidence on fields that fail the sanity checks', () => {
    const r = parseNutritionFacts('Total Carbohydrate 4g\nDietary Fiber 40g');
    expect(r.issues.map((i) => i.code)).toContain('fiber_exceeds_carbohydrate');
    expect(r.fields.dietaryFiberG!.confidence).toBeLessThan(0.8);
    expect(r.fields.dietaryFiberG!.notes).toContain('sanity: fiber_exceeds_carbohydrate');
  });

  it('skips stray characters between label and value at a cost', () => {
    const f = parseNutritionFacts('Protein ~~ ° 3g').fields.proteinG!;
    expect(f.value).toBe(3);
  });

  describe('a serving size whose "g" was read twice, as "9g"', () => {
    const label = (serving: string, rest = 'Calories 140\nTotal Fat 4.5g 6%\nTotal Carbohydrate 24g 9%\nProtein 2g') =>
      parseNutritionFacts(`Serving size ${serving}\nAmount per serving\n${rest}`);

    it('is corrected for a small item, and marked to check', () => {
      const r = label('1 bar (359g)');
      expect(r.facts.servingSizeGrams).toBe(35);
      expect(r.fields.servingSizeGrams!.confidence).toBeLessThan(0.8);
      expect(r.fields.servingSizeGrams!.notes.join()).toMatch(/read twice/);
    });

    it('is kept but marked to check when the food could weigh that much', () => {
      const r = label('1 container (359g)');
      expect(r.facts.servingSizeGrams).toBe(359);
      expect(r.fields.servingSizeGrams!.confidence).toBeLessThan(0.8);
    });

    it('leaves real sizes ending in 9 alone', () => {
      expect(label('1 bar (39g)').fields.servingSizeGrams).toMatchObject({ value: 39, confidence: 0.95 });
      expect(label('1 bar (35g)').fields.servingSizeGrams).toMatchObject({ value: 35, confidence: 0.95 });
      // 24 g can't hold 30 g of carbohydrate, and without the other values there is nothing to compare.
      const yogurt = 'Calories 200\nTotal Fat 4g 5%\nTotal Carbohydrate 30g 11%\nProtein 10g';
      expect(label('1 cup (249g)', yogurt).fields.servingSizeGrams).toMatchObject({ value: 249, confidence: 0.95 });
      expect(label('1 bar (359g)', 'Calories 140').facts.servingSizeGrams).toBe(359);
    });
  });

  it('does not read the serving size after "servings per container" as the count', () => {
    const r = parseNutritionFacts('8 servings per container 2/3 cup (55g)\nServing size');
    expect(r.facts.servingsPerContainer).toBe(8);
    expect(parseNutritionFacts('Servings per container 2/3 cup').facts.servingsPerContainer).toBeUndefined();
  });

  it('lowers confidence on a calorie value a label cannot print (110 misread as 1)', () => {
    const f = parseNutritionFacts('Calories 1\nTotal Fat 1.5g').fields.calories!;
    expect(f.value).toBe(1);
    expect(f.confidence).toBeLessThan(0.8);
  });

  it('restores a decimal point read as a space on fat lines ("1 59" → 1.5)', () => {
    const r = parseNutritionFacts('Total Fat 1 59 2%\nSaturated Fat 0 5g 3%\nTrans Fat 4 5g');
    expect(r.facts).toEqual({ totalFatG: 1.5, saturatedFatG: 0.5, transFatG: 4.5 });
    expect(r.fields.totalFatG!.notes.join()).toMatch(/decimal point lost/);
    expect(r.fields.totalFatG!.confidence).toBeLessThan(0.95);
  });

  it('does not invent a half gram where labels never print one', () => {
    // 5 g and above, fat is whole grams; protein and carbohydrate are always whole grams.
    expect(parseNutritionFacts('Total Fat 8 5g').facts.totalFatG).toBe(8);
    expect(parseNutritionFacts('Protein 1 5g').facts.proteinG).toBe(1);
    // A unit already read means the next number is something else (a %DV).
    expect(parseNutritionFacts('Total Fat 1g 5%').facts.totalFatG).toBe(1);
  });

  it('reads misspelled "Less than" as less than', () => {
    expect(parseNutritionFacts('Dietary Fiber Loss than 1g 2%').facts.dietaryFiberG).toBe(0.5);
    expect(parseNutritionFacts('Fiber Loss Ban 19').facts.dietaryFiberG).toBe(0.5);
    expect(parseNutritionFacts('Dietary Fiber Lesthan 1g').facts.dietaryFiberG).toBe(0.5);
  });

  it('does not take unrelated junk before a value as "less than"', () => {
    expect(parseNutritionFacts('Dietary Fiber ~~ 3g').facts.dietaryFiberG).toBe(3);
    expect(parseNutritionFacts('Dietary Fiber Ea) 3g').facts.dietaryFiberG).toBe(3);
  });

  it('reads calories that OCR put on the "Amount per serving" line above the label', () => {
    const r = parseNutritionFacts('Serving size 1 Slice (45g)\nAmount per serving 110\nCalories\n% Daily Value*\nTotal Fat 1.5g 2%');
    expect(r.facts.calories).toBe(110);
    expect(r.fields.calories!.notes.join()).toMatch(/line above/);
  });

  it('prefers "Amount per serving 190" over a stray %DV number after Calories', () => {
    const r = parseNutritionFacts('Amount per serving 190 LOOK\nCalories % Daily Value* 21%\nTotal Fat 16g 21%');
    expect(r.facts.calories).toBe(190);
  });

  it('still reads calories that follow the label directly', () => {
    expect(parseNutritionFacts('Amount per serving\nCalories 230\n% Daily Value').facts.calories).toBe(230);
    expect(parseNutritionFacts('Amount per serving 2\nCalories 230').facts.calories).toBe(230);
  });

  describe('missing-value recovery', () => {
    it('declares nutrients in "Not a significant source of ..." as zero', () => {
      const r = parseNutritionFacts(
        'Calories 0\nTotal Fat 0g 0%\nSodium 40mg 2%\nTotal Carb. 0g 0%\nProtein 0g\nNot a significant source of sat. fat, trans fat, cholest., fiber, vit. D, calcium and iron.\n*The % Daily Value',
      );
      expect(r.facts).toMatchObject({ saturatedFatG: 0, transFatG: 0, cholesterolMg: 0, dietaryFiberG: 0, sodiumMg: 40 });
      expect(r.facts.totalSugarsG).toBeUndefined();
      expect(r.fields.transFatG!.notes.join()).toMatch(/not a significant source/);
    });

    it('tells added sugars from total sugars in that sentence, even misread', () => {
      const r = parseNutritionFacts('Total Sugars less than 1g\nProtein 2g\nNot a signiflcant source of added sugars.\n* The % Daily Value');
      expect(r.facts.addedSugarsG).toBe(0);
      expect(r.facts.totalSugarsG).toBe(0.5);
    });

    it('does not let the sentence override a value read from the panel', () => {
      const r = parseNutritionFacts('Saturated Fat 1g 5%\nNot a significant source of saturated fat.');
      expect(r.facts.saturatedFatG).toBe(1);
    });

    it('does not read a percentage claim as calories', () => {
      const r = parseNutritionFacts('Serving size Amount per serving 210 Kition. Calories 30% less fat. % Daily Value*\nTotal Fat 8g 12%');
      expect(r.facts.calories).toBe(210);
    });

    it('replaces a weak first read of a label with a sure later one', () => {
      const r = parseNutritionFacts('COMPLETE PROTEIN Includes 0g Added Sugars 0%\nCalories 150\nTotal Fat 3g 4%\nProtein 23g 46%');
      expect(r.facts.proteinG).toBe(23);
    });

    it('distrusts a value reached by skipping words', () => {
      const r = parseNutritionFacts('Calories Vitamin D 0mcg 0% Calcium 10mg\nTotal Fat 0g 0%');
      expect(r.fields.calories?.confidence ?? 0).toBeLessThan(0.75);
    });

    it('reads a misspelled long label instead of its short alias followed by junk', () => {
      expect(parseNutritionFacts('Total Carbohydrato 8g 3%\nDietary Fiber 3g 11%').facts.totalCarbohydrateG).toBe(8);
    });

    it('reads abbreviations: Cholest., Serv Size, Amount p. serving', () => {
      const r = parseNutritionFacts('Serv Size: 1 Tbsp (21g)\nAmount p. serving 150\nCalories % Daily Value*\nCholest. 10mg (3% DV)');
      expect(r.facts).toMatchObject({ servingSizeGrams: 21, calories: 150, cholesterolMg: 10 });
    });

    it('reads a serving size printed before its label', () => {
      const r = parseNutritionFacts('20 servings per container 1/3 cup (30g) Serving size\nAmount per serving\nCalories 160');
      expect(r.facts.servingSizeGrams).toBe(30);
      expect(r.fields.servingSizeGrams!.confidence).toBeLessThan(0.8);
    });

    it('prefers "2 Tbsp (37g)" over a bare number after the label from another row', () => {
      const r = parseNutritionFacts('Serv. size Includes 19g Added Sugars 38% 2 1bsp (37g)\nCalories 200');
      expect(r.facts.servingSizeGrams).toBe(37);
    });

    it('reads Canadian bilingual labels', () => {
      const r = parseNutritionFacts(
        'Per 1 cup (40 g)\nCalories 150\nFat / Lipides 2 g 3%\nSaturated / saturés 0.5 g 3 %\n+ Trans / trans 0 g\nCarbohydrate / Glucides 21 g\nFibre / Fibres 5 g 18%\nSugars / Sucres 0 g\nProtein / Protéines 13 g\nCholesterol / Cholestérol 0 mg\nSodium 125 mg 5%',
      );
      expect(r.facts).toMatchObject({
        servingSizeGrams: 40, calories: 150, totalFatG: 2, saturatedFatG: 0.5, transFatG: 0,
        totalCarbohydrateG: 21, dietaryFiberG: 5, totalSugarsG: 0, proteinG: 13, cholesterolMg: 0, sodiumMg: 125,
      });
    });
  });

  describe('two-column labels', () => {
    const coconut = [
      'Nutrition Facts',
      'About 2 servings per container',
      'Serving size 8 FL OZ (240 mL)',
      'per Serving per Container',
      'Calories 45 90',
      '% Daily Value* % Daily Value*',
      'Total Fat 0g 0% 0g 0%',
      'Sodium 105mg 5% 220mg 10%',
      'Total Carbohydrate 11g 4% 23g 8%',
      'Total Sugars 11g 22g',
      'Incl. Added Sugars 2g 4%',
      '1g 2%',
      'Protein 0g 0g',
    ].join('\n');

    it('reads the per-serving column', () => {
      const r = parseNutritionFacts(coconut);
      expect(r.facts).toMatchObject({ calories: 45, sodiumMg: 105, totalCarbohydrateG: 11, totalSugarsG: 11, proteinG: 0 });
    });

    it('takes the smaller value when OCR puts the second column first', () => {
      const r = parseNutritionFacts(coconut);
      expect(r.facts.addedSugarsG).toBe(1);
      expect(r.fields.addedSugarsG!.notes.join()).toMatch(/smaller/);
    });

    it('lowers confidence when only one column was read', () => {
      const r = parseNutritionFacts(
        'Per 3/4 cup cereal Per 3/4 cup cereal with 1/2 cup skim milk\nCalories 290\n%DV* %DV*\nTotal Fat 9g 12% 9g 12%\nProtein 10g',
      );
      expect(r.facts.calories).toBe(290);
      expect(r.fields.calories!.confidence).toBeLessThan(0.8);
      expect(r.fields.proteinG!.confidence).toBeLessThan(0.8);
      expect(r.fields.totalFatG!.confidence).toBeGreaterThan(0.9);
    });

    it('takes the second column when the serving size names it', () => {
      const pouch = parseNutritionFacts(
        'Serving size 1 pouch (240g)\nPer cup (150g) Per pouch\nCalories 280 440\n%DV* %DV*\nTotal Fat 4.5g 6% 8g 10%\nTotal Carbohydrate 53g 19% 85g 31%',
      );
      expect(pouch.facts).toMatchObject({ calories: 440, totalFatG: 8, totalCarbohydrateG: 85 });
      const bowl = parseNutritionFacts(
        'Serving size 2/3 cup cereal (55g)\nSnack Per 1/3 cup (30g) Bowl Per 2/3 cup (55g)\nCalories 140 260\n% DV* % DV*\nSodium 25mg 1% 40mg 2%',
      );
      expect(bowl.facts).toMatchObject({ calories: 260, sodiumMg: 40 });
    });

    it('does not take the next row as the second column', () => {
      const r = parseNutritionFacts('Calories 140 210\n% DV** % DV**\nProtein 5g\nVitamin D 4mcg 20%');
      expect(r.facts.proteinG).toBe(5);
    });

    it('does not count OCR spellings of "servings per container" as a second column', () => {
      const r = parseNutritionFacts('About 34 servirgs per container\nCalories 190\n% Daily Value*\nProtein 7g');
      expect(r.fields.calories!.notes.join()).not.toMatch(/two-column/);
    });

    it('leaves single-column labels alone, even with "servings per container"', () => {
      const r = parseNutritionFacts('1 serving per container\nCalories 230\n% Daily Value*\nTotal Fat 8g 10%\nProtein 3g');
      expect(r.fields.calories!.notes.join()).not.toMatch(/two-column/);
      expect(r.fields.proteinG!.confidence).toBeGreaterThan(0.85);
    });
  });

  it('keeps confidence within 0..1', () => {
    const r = parseNutritionFacts('Cholesteroi Orng 9%\nSod1um l6Orng 70%\nTota1 Fat lOO 2%');
    for (const f of Object.values(r.fields)) {
      expect(f.confidence).toBeGreaterThanOrEqual(0.05);
      expect(f.confidence).toBeLessThanOrEqual(0.99);
    }
  });
});

describe('misreads the label rules can catch', () => {
  it('drops a table line read as a last calorie digit', () => {
    const r = readFields('Calories 1601\nTotal Fat 8g 10%');
    expect(r.calories?.value).toBe(160);
    expect(r.calories?.notes.join()).toMatch(/table line/);
  });

  it('keeps calories a label can print', () => {
    expect(readFields('Calories 1600').calories?.value).toBe(1600);
    expect(readFields('Calories 45').calories?.value).toBe(45);
  });

  it('reads a last "3" or "8" as the "g" when the %DV says so', () => {
    expect(readFields('Total Carbohydrate 223 8%').totalCarbohydrateG?.value).toBe(22);
    expect(readFields('Total Carbohydrate 148 5%').totalCarbohydrateG?.value).toBe(14);
  });

  it('keeps a real last 3 or 8 that the %DV confirms', () => {
    expect(readFields('Total Carbohydrate 38 14%').totalCarbohydrateG?.value).toBe(38);
    expect(readFields('Dietary Fiber 3 11%').dietaryFiberG?.value).toBe(3);
  });
});

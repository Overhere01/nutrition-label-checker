import { describe, expect, it } from 'vitest';
import { checkNumbers, type SanityCode } from './sanity';
import * as labels from './__fixtures__/labels';

const codes = (facts: Parameters<typeof checkNumbers>[0]): SanityCode[] => checkNumbers(facts).map((i) => i.code);

describe('checkNumbers', () => {
  it.each(Object.entries(labels))('finds nothing wrong with %s', (_name, facts) => {
    expect(checkNumbers(facts)).toEqual([]);
  });

  it('finds nothing wrong with an empty label', () => {
    expect(checkNumbers({})).toEqual([]);
  });

  it('flags negative and non-finite values and skips relational checks on them', () => {
    const issues = checkNumbers({ totalCarbohydrateG: -3, dietaryFiberG: 2, sodiumMg: Number.NaN });
    expect(issues.map((i) => i.code).sort()).toEqual(['negative', 'not_finite']);
  });

  it('flags fiber greater than carbohydrate (e.g. "12" misread from "1.2")', () => {
    expect(codes({ totalCarbohydrateG: 5, dietaryFiberG: 12 })).toContain('fiber_exceeds_carbohydrate');
  });

  it('allows fiber equal to carbohydrate, and rounding slack', () => {
    expect(codes({ totalCarbohydrateG: 1, dietaryFiberG: 1 })).toEqual([]);
    expect(codes({ totalCarbohydrateG: 0, dietaryFiberG: 0.5 })).toEqual([]);
  });

  it('flags sugars over carbohydrate and added over total sugars', () => {
    expect(codes({ totalCarbohydrateG: 10, totalSugarsG: 18 })).toContain('sugars_exceed_carbohydrate');
    expect(codes({ totalSugarsG: 4, addedSugarsG: 9 })).toContain('added_exceeds_total_sugars');
  });

  it('warns when fiber plus sugars exceed carbohydrate', () => {
    const issues = checkNumbers({ totalCarbohydrateG: 10, dietaryFiberG: 6, totalSugarsG: 7 });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: 'fiber_plus_sugars_exceed_carbohydrate', severity: 'warning' });
  });

  it('flags saturated plus trans fat over total fat', () => {
    expect(codes({ totalFatG: 3, saturatedFatG: 3, transFatG: 1 })).toContain('fat_parts_exceed_total_fat');
    expect(codes({ totalFatG: 3, saturatedFatG: 3 })).toEqual([]);
  });

  it('flags macros heavier than the serving', () => {
    expect(codes({ servingSizeGrams: 30, totalFatG: 10, totalCarbohydrateG: 25, proteinG: 5 })).toContain(
      'macros_exceed_serving_size',
    );
  });

  it('flags calories denser than pure fat', () => {
    expect(codes({ servingSizeGrams: 14, calories: 1200 })).toContain('calories_exceed_energy_density');
  });

  it('warns when calories do not match the macros (dropped or extra digit)', () => {
    expect(codes({ ...labels.wholeWheatBread, calories: 1100 })).toContain('calories_mismatch_macros');
    expect(codes({ ...labels.wholeWheatBread, calories: 11 })).toContain('calories_mismatch_macros');
  });

  it('tolerates high-fiber foods where fiber adds few calories', () => {
    // 30 g carbs of which 14 g fiber, 2 g fat, 4 g protein: label 90 kcal.
    expect(codes({ calories: 90, totalFatG: 2, totalCarbohydrateG: 30, dietaryFiberG: 14, proteinG: 4 })).toEqual([]);
  });

  it('flags calorie values a label cannot print', () => {
    for (const kcal of [1, 3, 47, 113, 230.5]) expect(codes({ calories: kcal })).toContain('calories_not_rounded');
    for (const kcal of [0, 5, 35, 50, 60, 110, 1200]) expect(codes({ calories: kcal })).not.toContain('calories_not_rounded');
  });

  it('flags non-positive servings per container', () => {
    expect(codes({ servingsPerContainer: 0 })).toContain('servings_not_positive');
  });

  it('warns on implausible sodium and cholesterol', () => {
    expect(codes({ sodiumMg: 17000 })).toContain('sodium_implausible');
    expect(codes({ cholesterolMg: 3000 })).toContain('cholesterol_implausible');
  });
});

import { describe, expect, it } from 'vitest';
import { calorieShare } from './calories';
import { cola, oliveOil, plainGreekYogurt, wholeWheatBread } from './__fixtures__/labels';

describe('calorieShare', () => {
  it('gives the share of a 2000 kcal day', () => {
    const r = calorieShare(wholeWheatBread);
    expect(r.calories).toBe(110);
    expect(r.dailyShare).toBeCloseTo(0.055);
  });

  it('scales by servings and a custom target', () => {
    const r = calorieShare(wholeWheatBread, { servingsEaten: 2, dailyCalories: 1600 });
    expect(r.calories).toBe(220);
    expect(r.dailyShare).toBeCloseTo(0.1375);
  });

  it('splits calories by macronutrient using 9/4/4', () => {
    const r = calorieShare(oliveOil);
    expect(r.macroShares).toEqual({ fat: 1, carbohydrate: 0, protein: 0 });
    const bread = calorieShare(wholeWheatBread).macroShares!;
    expect(bread.fat + bread.carbohydrate + bread.protein).toBeCloseTo(1);
    expect(bread.carbohydrate).toBeCloseTo(80 / 113.5);
  });

  it('reports the share of calories from added sugar', () => {
    expect(calorieShare(cola).addedSugarCalorieShare).toBeCloseTo(156 / 140);
  });

  it('reports protein per 100 calories, whatever the servings eaten', () => {
    expect(calorieShare(plainGreekYogurt).proteinPer100Calories).toBeCloseTo(17.78);
    expect(calorieShare(plainGreekYogurt, { servingsEaten: 3 }).proteinPer100Calories).toBeCloseTo(17.78);
    expect(calorieShare({ calories: 180, proteinG: 7 }).proteinPer100Calories).toBeCloseTo(3.89);
    expect(calorieShare(oliveOil).proteinPer100Calories).toBe(0);
    expect(calorieShare({ calories: 90 }).proteinPer100Calories).toBeNull();
    expect(calorieShare({ proteinG: 16 }).proteinPer100Calories).toBeNull();
  });

  it('returns nulls for missing values instead of NaN', () => {
    const r = calorieShare({});
    expect(r).toEqual({ calories: null, dailyShare: null, macroShares: null, addedSugarCalorieShare: null, proteinPer100Calories: null });
  });

  it('handles a zero-calorie item (water, diet soda)', () => {
    const r = calorieShare({ calories: 0, totalFatG: 0, totalCarbohydrateG: 0, proteinG: 0, addedSugarsG: 0 });
    expect(r.dailyShare).toBe(0);
    expect(r.macroShares).toBeNull();
    expect(r.addedSugarCalorieShare).toBeNull();
    expect(r.proteinPer100Calories).toBeNull();
  });

  it('rejects a non-positive target', () => {
    expect(() => calorieShare(cola, { dailyCalories: 0 })).toThrow(RangeError);
  });
});

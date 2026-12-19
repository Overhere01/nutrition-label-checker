import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from './evaluate';
import { loadSettings, parseSettings, saveSettings } from './storage';

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

describe('saved settings', () => {
  it('keeps the daily targets between visits and starts each meal fresh', () => {
    const s = memory();
    saveSettings({ isGrainProduct: true, dailySugarBudgetG: 36, sugarEatenTodayG: 12, servingsEaten: 2, dailyCalories: 2400 }, s);
    expect(loadSettings(s)).toEqual({ ...DEFAULT_SETTINGS, dailySugarBudgetG: 36, dailyCalories: 2400 });
  });

  it('falls back to defaults for missing, damaged or nonsense entries', () => {
    expect(loadSettings(memory())).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{not json')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('[1,2]')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{"dailySugarBudgetG":-5,"dailyCalories":"lots"}')).toEqual(DEFAULT_SETTINGS);
  });

  it('works when storage is unavailable', () => {
    expect(loadSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(() =>
      saveSettings(DEFAULT_SETTINGS, {
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
      }),
    ).not.toThrow();
  });
});

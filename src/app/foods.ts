import { useCallback, useEffect, useRef, useState } from 'react';
import { checkSugarBudget, type NutrientField, type NutritionFacts } from '../rules';

/** A checked label kept for next time. The name identifies it, ignoring case. Verdicts are worked out again, never stored. */
export interface SavedFood {
  name: string;
  facts: NutritionFacts;
  isGrainProduct: boolean;
}

/** Something eaten today. Holds its own grams, so editing a saved food later doesn't change it. */
export interface LogEntry {
  id: string;
  name: string;
  servings: number;
  /** Sugar for all the servings. */
  sugarG: number;
  /** Added sugar wasn't on the label, so these are total sugars. */
  fromTotalSugars: boolean;
}

export interface DayLog {
  /** The local day, as Date.toDateString() writes it. */
  day: string;
  entries: LogEntry[];
  /** Sugar typed in for food without a label. */
  otherSugarG: number;
}

export const FOODS_KEY = 'label-checker:foods:v1';
export const TODAY_KEY = 'label-checker:today:v1';

const FIELDS: NutrientField[] = [
  'servingSizeGrams', 'servingsPerContainer', 'calories', 'totalFatG', 'saturatedFatG', 'transFatG', 'cholesterolMg',
  'sodiumMg', 'totalCarbohydrateG', 'dietaryFiberG', 'totalSugarsG', 'addedSugarsG', 'proteinG',
];

const isAmount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isName = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

function parseJson(raw: string | null): unknown {
  try {
    return JSON.parse(raw ?? 'null');
  } catch {
    return null;
  }
}

/** Saved foods; damaged entries and values are dropped, the rest kept. */
export function parseFoods(raw: string | null): SavedFood[] {
  const data = parseJson(raw);
  if (!Array.isArray(data)) return [];
  return data.filter(isObject).flatMap(({ name, facts, isGrainProduct }) => {
    if (!isName(name) || !isObject(facts)) return [];
    const kept: NutritionFacts = Object.fromEntries(FIELDS.filter((f) => isAmount(facts[f])).map((f) => [f, facts[f]]));
    return [{ name, facts: kept, isGrainProduct: isGrainProduct === true }];
  });
}

/** Today's log. One saved on another day is dropped, so each day starts empty. */
export function parseDay(raw: string | null, day = new Date().toDateString()): DayLog {
  const data = parseJson(raw);
  if (!isObject(data) || data.day !== day) return { day, entries: [], otherSugarG: 0 };
  const entries = Array.isArray(data.entries) ? data.entries.filter(isObject) : [];
  return {
    day,
    entries: entries.flatMap(({ id, name, servings, sugarG, fromTotalSugars }) =>
      isName(id) && isName(name) && isAmount(servings) && isAmount(sugarG)
        ? [{ id, name, servings, sugarG, fromTotalSugars: fromTotalSugars === true }]
        : [],
    ),
    otherSugarG: isAmount(data.otherSugarG) ? data.otherSugarG : 0,
  };
}

export function findFood(foods: readonly SavedFood[], name: string): SavedFood | undefined {
  const wanted = name.trim().toLowerCase();
  return foods.find((f) => f.name.toLowerCase() === wanted);
}

/** Adds a food first in the list, or replaces the one with the same name where it stands. */
export function putFood(foods: readonly SavedFood[], food: SavedFood): SavedFood[] {
  const old = findFood(foods, food.name);
  return old ? foods.map((f) => (f === old ? food : f)) : [food, ...foods];
}

/** The log entry for a meal, or null when the food has no sugar value to count. */
export function logEntry(name: string, facts: NutritionFacts, servings: number): LogEntry | null {
  const { mealSugarG, basis } = checkSugarBudget(facts, { servingsEaten: servings });
  if (mealSugarG === null) return null;
  return { id: crypto.randomUUID(), name, servings, sugarG: mealSugarG, fromTotalSugars: basis === 'total_sugars' };
}

/** Sugar eaten today, leaving out one entry when its food is the one being checked, so it isn't counted twice. */
export function sugarToday(log: DayLog, exceptId?: string | null): number {
  return log.entries.reduce((sum, e) => (e.id === exceptId ? sum : sum + e.sugarG), log.otherSugarG);
}

/**
 * A value kept in localStorage. Each change starts from what is stored now, so two open tabs don't undo each
 * other's changes. `update` returns false when the browser won't store it: the change then lasts until the page closes.
 */
export function useStored<T>(key: string, parse: (raw: string | null) => T): [T, (change: (old: T) => T) => boolean, () => void] {
  const [value, setValue] = useState<T>(() => read(key, parse) ?? parse(null));
  const latest = useRef(value);
  const blocked = useRef(false);

  const show = useCallback((next: T) => {
    latest.current = next;
    setValue(next);
  }, []);
  const refresh = useCallback(() => {
    if (!blocked.current) show(read(key, parse) ?? latest.current);
  }, [key, parse, show]);
  const update = useCallback(
    (change: (old: T) => T) => {
      const next = change((blocked.current ? null : read(key, parse)) ?? latest.current);
      try {
        localStorage.setItem(key, JSON.stringify(next));
        blocked.current = false;
      } catch {
        blocked.current = true;
      }
      show(next);
      return !blocked.current;
    },
    [key, parse, show],
  );

  useEffect(() => {
    const onStorage = (e: StorageEvent) => (e.key === key || e.key === null) && refresh();
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [key, refresh]);

  return [value, update, refresh];
}

function read<T>(key: string, parse: (raw: string | null) => T): T | null {
  try {
    return parse(localStorage.getItem(key));
  } catch {
    return null; // storage blocked
  }
}

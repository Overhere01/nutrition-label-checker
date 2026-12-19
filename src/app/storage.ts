import { DEFAULT_SETTINGS, type Settings } from './evaluate';

const KEY = 'label-checker:settings:v1';

/**
 * Settings saved from an earlier visit, merged over the defaults. Anything missing, of the wrong
 * type or negative falls back to its default, so a damaged entry can't break the page.
 */
export function parseSettings(raw: string | null): Settings {
  if (!raw) return DEFAULT_SETTINGS;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return DEFAULT_SETTINGS;
  }
  if (typeof data !== 'object' || data === null) return DEFAULT_SETTINGS;
  const d = data as Record<string, unknown>;
  const num = (key: keyof Settings, fallback: number) => {
    const v = d[key];
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;
  };
  return {
    isGrainProduct: typeof d.isGrainProduct === 'boolean' ? d.isGrainProduct : DEFAULT_SETTINGS.isGrainProduct,
    dailySugarBudgetG: num('dailySugarBudgetG', DEFAULT_SETTINGS.dailySugarBudgetG),
    sugarEatenTodayG: num('sugarEatenTodayG', DEFAULT_SETTINGS.sugarEatenTodayG),
    servingsEaten: num('servingsEaten', DEFAULT_SETTINGS.servingsEaten),
    dailyCalories: num('dailyCalories', DEFAULT_SETTINGS.dailyCalories),
  };
}

/**
 * Only the settings about the person are kept between visits. "Grain product", servings and
 * sugar eaten today are about one meal, so each visit starts them fresh.
 */
export function loadSettings(storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): Settings {
  const saved = parseSettings(storage?.getItem(KEY) ?? null);
  return {
    ...DEFAULT_SETTINGS,
    dailySugarBudgetG: saved.dailySugarBudgetG,
    dailyCalories: saved.dailyCalories,
  };
}

export function saveSettings(settings: Settings, storage: Pick<Storage, 'setItem'> | undefined = safeStorage()): void {
  try {
    storage?.setItem(KEY, JSON.stringify({ dailySugarBudgetG: settings.dailySugarBudgetG, dailyCalories: settings.dailyCalories }));
  } catch {
    // Storage full or blocked (private browsing): settings just aren't remembered.
  }
}

function safeStorage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

import { ALLERGENS, type AllergenKey } from './allergens';

const KEY = 'label-checker:allergens:v1';

/** The allergens chosen on an earlier visit. Unknown or damaged entries are dropped. Kept on this device only. */
export function parseProfile(raw: string | null): AllergenKey[] {
  try {
    const data: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(data) ? ALLERGENS.map((a) => a.key).filter((k) => data.includes(k)) : [];
  } catch {
    return [];
  }
}

export function loadProfile(): AllergenKey[] {
  try {
    return parseProfile(localStorage.getItem(KEY));
  } catch {
    return [];
  }
}

export function saveProfile(keys: readonly AllergenKey[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(keys));
  } catch {
    // Storage blocked (private browsing): the choice just isn't remembered.
  }
}

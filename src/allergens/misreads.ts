import type { AllergenKey } from './allergens';

/**
 * Common allergen words, for spotting ones the reader got one letter wrong ("SUYBEAN"). Kept short on purpose:
 * rarer dictionary terms ("plaice", "tomme") are one letter from everyday words ("place", "gomme").
 * shortcut: one wrong letter, in words of five letters or more; "milk", "eggs", "soy" and "fish" are too short to tell apart.
 */
const WORDS: Record<AllergenKey, string[]> = {
  milk: ['butter', 'buttermilk', 'casein', 'caseinate', 'cheddar', 'cheese', 'cream', 'lactose', 'mozzarella', 'parmesan', 'yogurt'],
  eggs: ['albumen', 'albumin'],
  fish: ['anchovies', 'anchovy', 'haddock', 'halibut', 'herring', 'mackerel', 'pollock', 'salmon', 'sardine', 'sardines', 'tilapia'],
  crustacean_shellfish: ['crabmeat', 'crayfish', 'crustacean', 'crustaceans', 'lobster', 'prawn', 'prawns', 'shellfish', 'shrimp'],
  tree_nuts: [
    'almond', 'almonds', 'cashew', 'cashews', 'hazelnut', 'hazelnuts', 'macadamia', 'pecan', 'pecans', 'pistachio', 'pistachios',
    'walnut', 'walnuts',
  ],
  peanuts: ['peanut', 'peanuts'],
  wheat: ['gluten', 'semolina', 'wheat'],
  soybeans: ['soybean', 'soybeans'],
  sesame: ['sesame'],
};

/** Real words one letter from the ones above. */
const REAL_WORDS = new Set(
  ('batter better bitter butler buster butted cutter gutter mutter nutter putter utter buttery casei casing cheat cheesy ' +
    'creak creamy dream scream lactase lactone lactoses hearing erring saloon salon brawn drawn mobster').split(' '),
);

/** Whether one letter changed, added or missing turns a into b. */
function oneLetterApart(a: string, b: string): boolean {
  const long = Math.max(a.length, b.length), short = Math.min(a.length, b.length);
  if (a === b || long - short > 1) return false;
  let start = 0;
  while (start < short && a[start] === b[start]) start++;
  let end = 0;
  while (end < short - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return long - start - end === 1;
}

/** The allergen words that a word (lowercase, not a dictionary word itself) may be a misreading of. */
export function likelyAllergenWords(word: string): { key: AllergenKey; word: string }[] {
  if (word.length < 5 || REAL_WORDS.has(word)) return [];
  return (Object.entries(WORDS) as [AllergenKey, string[]][]).flatMap(([key, words]) => {
    const match = words.find((w) => oneLetterApart(word, w));
    return match ? [{ key, word: match }] : [];
  });
}

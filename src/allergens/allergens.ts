/** Kept apart from check.ts so the app can load a saved choice without the dictionary. */
/** The nine FDA major food allergens. Keys are the dictionary's. */
export const ALLERGENS = [
  { key: 'milk', name: 'Milk', examples: 'Includes whey, casein, butter, cheese' },
  { key: 'eggs', name: 'Eggs', examples: 'Includes albumin, egg yolk' },
  { key: 'fish', name: 'Fish', examples: 'Includes anchovy, cod, fish sauce' },
  { key: 'crustacean_shellfish', name: 'Crustacean shellfish', examples: 'Includes shrimp, crab, lobster' },
  { key: 'tree_nuts', name: 'Tree nuts', examples: 'The FDA\u2019s 12, such as almond, cashew, walnut. Not coconut.' },
  { key: 'peanuts', name: 'Peanuts', examples: 'Includes peanut butter, arachis oil' },
  { key: 'wheat', name: 'Wheat', examples: 'Includes semolina, spelt, durum' },
  { key: 'soybeans', name: 'Soybeans', examples: 'Includes soy lecithin, tofu, edamame' },
  { key: 'sesame', name: 'Sesame', examples: 'Includes tahini, sesame oil' },
] as const;
export type AllergenKey = (typeof ALLERGENS)[number]['key'];

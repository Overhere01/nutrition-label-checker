import { describe, expect, it } from 'vitest';
import { ALLERGENS } from './allergens';
import { checkAllergens, checkReadings, ingredientStatement, joinLines, type TextLine } from './check';

/** Lines well inside the photo, read with good confidence. */
const lines = (...texts: string[]): TextLine[] =>
  texts.map((text, i) => ({ text, confidence: 0.95, minX: 0.1, maxX: 0.9, minY: 0.1 + i * 0.05, maxY: 0.14 + i * 0.05 }));
const ALL = ['milk', 'eggs', 'fish', 'crustacean_shellfish', 'tree_nuts', 'peanuts', 'wheat', 'soybeans', 'sesame'] as const;

describe('checkAllergens', () => {
  it('finds other names for an allergen', () => {
    const r = checkAllergens(lines('INGREDIENTS: SUGAR, WHEY, SALT.'), ['milk']);
    expect(r.state).toBe('contains');
    expect(r.findings).toMatchObject([{ key: 'milk', terms: ['whey'], level: 'red' }]);
  });

  // "Includes albumin, egg yolk" on the page is a promise: each example must be found on its own.
  it.each(ALLERGENS.flatMap(({ key, examples }) =>
    examples.replace(/^.*?(Includes|such as) /, '').replace(/\..*$/, '').split(', ').map((word) => [word, key] as const),
  ))('finds "%s", which the page lists under %s', (word, key) => {
    const r = checkAllergens(lines(`Ingredients: sugar, ${word}, salt.`), ALL);
    expect(r.findings.map((f) => [f.key, f.terms, f.misreadOf])).toEqual([[key, [word], []]]);
  });

  it('shows names that are not always the allergen as amber, and egg albumin as red', () => {
    const level = (text: string) => checkAllergens(lines(`Ingredients: sugar, ${text}, salt.`), ALL).findings[0]?.level;
    expect([level('albumin'), level('arachis oil'), level('albumen'), level('durum'), level('egg albumin')]).toEqual(['amber', 'amber', 'red', 'red', 'red']);
  });

  it.each([
    ['red', {
      milk: ['lactalbumin', 'lactoglobulin', 'lactoferrin'], eggs: ['mayonnaise', 'ovalbumin', 'ovomucoid',
      'livetin', 'vitellin'], fish: ['bonito', 'isinglass'], crustacean_shellfish: ['langoustine',
      'crawfish'], tree_nuts: ['marzipan', 'gianduja', 'pignoli'], peanuts: ['arachis', 'monkey nuts',
      'goobers'], wheat: ['farina', 'farro'], soybeans: ['natto'], sesame: ['benne', 'gingelly', 'tahina'] }],
    ['amber', {
      milk: ['curds'], eggs: ['mayo', 'vegan mayonnaise', 'eggless mayonnaise'], fish: ['worcestershire sauce',
      'caviar'], tree_nuts: ['praline'], peanuts: ['beer nuts'], wheat: ['matzo', 'matzah', 'matzoh',
      'panko', 'udon'], soybeans: ['miso', 'textured vegetable protein'], sesame: ['halvah', 'halva', 'sesamol'] }],
  ])('shows foods and proteins not named after their allergen as %s', (level, names) => {
    const r = checkAllergens(lines(`Ingredients: ${Object.values(names).flat().join(', ')}.`), ALL);
    expect(Object.fromEntries(r.findings.map((f) => [f.key, f.terms]))).toEqual(names);
    expect(r.findings.filter((f) => f.level !== level || (level === 'red' && f.amberTerms.length > 0))).toEqual([]);
  });

  it.each([
    ['custard', ['milk', 'eggs'], 'amber'], ['eggnog', ['milk', 'eggs'], 'red'],
    ['nougat', ['eggs', 'tree_nuts'], 'amber'], ['pesto', ['milk', 'tree_nuts'], 'amber'],
    ['frangipane', ['milk', 'eggs', 'tree_nuts'], 'red'], ['vegan frangipane', ['tree_nuts'], 'red'],
    ['plant based frangipane', ['tree_nuts'], 'red'],
  ] as const)('warns about every allergen in %s, whichever one was chosen', (food, keys, level) => {
    const text = lines(`Ingredients: sugar, ${food}, salt.`);
    expect(checkAllergens(text, ALL).findings.map((f) => [f.key, f.level, f.terms])).toEqual(keys.map((key) => [key, level, [food]]));
    for (const key of keys) expect(checkAllergens(text, [key]).findings).toMatchObject([{ key, level }]);
  });

  it('does not take custard apple for custard, or rice and corn farina for wheat', () => {
    expect(checkAllergens(lines('Ingredients: custard apple, rice farina, corn farina, farina di riso, farina di mais.'), ALL).state).toBe('none-found');
  });

  it('shows egg-free kinds of mayonnaise as amber, not red', () => {
    const r = checkAllergens(lines('Ingredients: egg-free mayonnaise, plant-based mayonnaise, vegan spicy mayo.'), ALL);
    expect(r.findings.map((f) => [f.key, f.level])).toEqual([['eggs', 'amber']]);
  });

  it('only reports the chosen allergens', () => {
    const r = checkAllergens(lines('Ingredients: wheat flour, whey.'), ['eggs']);
    expect(r.state).toBe('none-found');
    expect(r.findings).toEqual([]);
  });

  it('makes may-contain lines amber, even when they wrap', () => {
    const r = checkAllergens(lines('Ingredients: sugar, cocoa butter.', 'May contain almonds and', 'peanuts.'), ALL);
    expect(r.state).toBe('check');
    expect(r.findings.map((f) => [f.key, f.level, f.precautionaryOnly])).toEqual([
      ['tree_nuts', 'amber', true],
      ['peanuts', 'amber', true],
    ]);
  });

  it('counts badges above the ingredient list as amber only', () => {
    const r = checkAllergens(lines('Made with real butter!', 'Protein 3g', 'Ingredients: oats, water, salt.'), ALL);
    expect(r.foundHeading).toBe(true);
    expect(r.state).toBe('check');
    expect(r.findings).toMatchObject([{ key: 'milk', level: 'amber', onlyOutside: true, terms: ['butter'] }]);
  });

  it('never drops list text that the reading put before the heading', () => {
    // A tilted photo: the second printed line came out before the "Ingredients" line.
    const r = checkAllergens(lines('ROASTED SLICED ALMONDS, SOY LECITHIN.', 'INGREDIENTS: CHOCOLATE LIQUOR, CANE SUGAR,', 'SEA SALT.'), ALL);
    expect(r.state).toBe('check');
    expect(r.findings.map((f) => [f.key, f.level, f.onlyOutside])).toEqual([
      ['tree_nuts', 'amber', true],
      ['soybeans', 'amber', true],
    ]);
  });

  it('keeps a red match in the list red when the same allergen is also outside it', () => {
    const r = checkAllergens(lines('Rich in milk!', 'Ingredients: whey, sugar.'), ['milk']);
    expect(r.findings).toMatchObject([{ level: 'red', terms: ['whey'], outsideTerms: ['milk'], onlyOutside: false }]);
  });

  it('gives none found for a list without the allergens, nutrition facts above it', () => {
    expect(checkAllergens(lines('Nutrition Facts', 'Protein 3g', 'Ingredients: oats, water, salt.'), ALL).state).toBe('none-found');
  });

  it('keeps a Contains line printed above the list', () => {
    const r = checkAllergens(lines('CONTAINS: MILK.', 'Nutrition Facts', 'Ingredients: sugar.'), ['milk']);
    expect(r.state).toBe('contains');
  });

  it('rejoins a word hyphenated across lines', () => {
    expect(joinLines(['Ingredients: WH-', 'EAT flour'])).toBe('Ingredients: WH-\nEAT flour');
    expect(checkAllergens(lines('Ingredients: enriched WH-', 'EAT flour.'), ['wheat']).state).toBe('contains');
  });

  it('never says none found for a photo without an ingredient list', () => {
    const r = checkAllergens(lines('Nutrition Facts', 'Calories 120', 'Total Fat 3g'), ALL);
    expect(r.state).toBe('no-list');
  });

  it('still reports what it finds when there is no heading', () => {
    expect(checkAllergens(lines('Wheat flour, sugar, eggs'), ['eggs']).state).toBe('contains');
  });

  it('turns none found into check carefully for hard-to-read or cut-off lines', () => {
    const hard = lines('Ingredients: oats, water.');
    hard[0]!.confidence = 0.5; // Vision's middle value: a real photo's "W.oat" for "Wheat" came at 0.5
    expect(checkAllergens(hard, ALL)).toMatchObject({ state: 'check', warnings: [{ kind: 'low-confidence', lines: 1 }] });
    const edge = lines('Ingredients: oats, water.');
    edge[0]!.maxX = 1;
    expect(checkAllergens(edge, ALL)).toMatchObject({ state: 'check', warnings: [{ kind: 'cut-off' }] });
  });

  it('never turns red into amber because of a reading problem', () => {
    const r = lines('Ingredients: milk.');
    r[0]!.confidence = 0.2;
    expect(checkAllergens(r, ['milk']).state).toBe('contains');
  });

  it('ignores reading problems outside the ingredient list', () => {
    const r = lines('Blurry photo of a mountain', 'Ingredients: oats.');
    r[0]!.confidence = 0.1;
    r[0]!.minY = 0;
    expect(checkAllergens(r, ALL).state).toBe('none-found');
  });

  it('shows dairy claims and misreads as amber, not red', () => {
    expect(checkAllergens(lines('Ingredients: non-dairy creamer (corn syrup).'), ['milk']).findings[0]?.level).toBe('amber');
    expect(checkAllergens(lines('Ingredients: hheat flour.'), ['wheat']).findings[0]).toMatchObject({ level: 'amber', terms: ['hheat flour'] });
  });

  it('explains coconut listed as a tree nut', () => {
    const f = checkAllergens(lines('Contains: Tree Nuts (Coconut).'), ['tree_nuts']).findings[0];
    expect(f?.level).toBe('amber');
    expect(f?.notes[0]).toMatch(/coconut/);
  });

  it('reads "Soy, Milk" as soy and milk, not "soy milk"', () => {
    const r = checkAllergens(lines('Ingredients: sugar. Made in a facility that processes peanuts, soy, milk and wheat.'), ['milk', 'soybeans']);
    expect(r.findings.map((f) => f.key).sort()).toEqual(['milk', 'soybeans']);
  });

  it('shows allergens named in a "contains none of" statement as amber, with a note', () => {
    const r = checkAllergens(lines('Ingredients: dextrose, sugar.', 'This product contains none of the following: Milk, Egg, Peanuts.'), ['milk', 'peanuts']);
    expect(r.state).toBe('check');
    expect(r.findings.map((f) => f.level)).toEqual(['amber', 'amber']);
    expect(r.findings[0]?.notes.join(' ')).toMatch(/free from/);
  });

  it('keeps an allergen red when it is an ingredient as well as in a "free from" claim', () => {
    expect(checkAllergens(lines('Ingredients: milk, sugar. Free from peanuts and milk.'), ['milk']).state).toBe('contains');
  });

  it('says when no text was read', () => {
    expect(checkAllergens([], ALL)).toMatchObject({ state: 'no-list', warnings: [{ kind: 'no-text' }] });
  });
});

describe('shared-equipment statements', () => {
  const levels = (...texts: string[]) => checkAllergens(lines(...texts), ALL).findings.map((f) => [f.key, f.level, f.precautionaryOnly]);

  it('counts "on equipment that also processes" as may contain, not as an ingredient', () => {
    // A real walnut bag, with the start of each line cut off.
    expect(levels('INGREDIENTS: WALNUTS.', 'SSED ON EQUIPMENT THAT ALSO PROCESSES', 'ITS, OTHER TREE NUTS, MILK, SOY, WHEAT.')).toEqual([
      ['tree_nuts', 'red', false], ['milk', 'amber', true], ['wheat', 'amber', true], ['soybeans', 'amber', true],
    ]);
    expect(levels('Ingredients: salt. Process in a facility that also process egg.')).toEqual([['eggs', 'amber', true]]);
  });

  it('keeps ingredients before it, and a Contains statement after it, plain', () => {
    expect(levels('Ingredients: milk, salt made on equipment that processes peanuts CONTAINS: WHEAT')).toEqual([
      ['milk', 'red', false], ['wheat', 'red', false], ['peanuts', 'amber', true],
    ]);
  });
});

describe('allergen words the reader got one letter wrong', () => {
  it('asks to check an allergen named only by a near-misspelling, next to a plain one', () => {
    // As Apple Vision read a real bottle, with full confidence.
    const r = checkAllergens(lines('INGREDIENTS: WATER, SUGAR, VEGETABLE OIL (HIGH OLEN)', 'SUYBEAN AND/OR HIGH OLEIC CANOLA. CONTAINS- A MILK DERIVATIVE.'), ALL);
    expect(r.findings.map((f) => [f.key, f.level, f.misreadOf])).toEqual([['milk', 'red', []], ['soybeans', 'amber', ['soybean']]]);
  });

  it('never calls it plain or "none found"', () => {
    const r = checkAllergens(lines('Ingredients: sugar, almonos, salt'), ['tree_nuts']);
    expect(r).toMatchObject({ state: 'check', findings: [{ level: 'amber', terms: ['almonos'], amberTerms: ['almonos'] }] });
  });

  it('names every allergen the word could be', () => {
    expect(checkAllergens(lines('Ingredients: almon'), ALL).findings.map((f) => f.key).sort()).toEqual(['fish', 'tree_nuts']);
  });

  it('leaves everyday words alone, and allergens already found', () => {
    expect(checkAllergens(lines('Ingredients: millet, peach, grill flavor, batter, lactase, glucono delta lactone', 'Store in a cool, dry place. % Daily Value. Creamy.'), ALL).findings).toEqual([]);
    expect(checkAllergens(lines('Ingredients: soybeans, suybean'), ['soybeans']).findings[0]).toMatchObject({ level: 'red', terms: ['soybeans'], misreadOf: [] });
  });

  it('only counts for the chosen allergens', () => {
    expect(checkAllergens(lines('Ingredients: suybean'), ['milk']).state).toBe('none-found');
  });
});

describe('ingredientStatement', () => {
  it('starts at the word Ingredients', () => {
    expect(ingredientStatement(['Net wt 12oz INGREDIENTS: corn', 'salt'])).toEqual({
      lines: ['INGREDIENTS: corn', 'salt'], indices: [0, 1], foundHeading: true,
    });
  });
});

describe('parseProfile', () => {
  it('keeps known allergens in list order and drops anything else', async () => {
    const { parseProfile } = await import('./profile');
    expect(parseProfile('["sesame","milk","gluten",3]')).toEqual(['milk', 'sesame']);
    expect(parseProfile('{"milk":true}')).toEqual([]);
    expect(parseProfile('not json')).toEqual([]);
    expect(parseProfile(null)).toEqual([]);
  });
});

describe('checkReadings', () => {
  const line = (text: string, y: number, confidence = 0.9): TextLine => ({ text, confidence, minX: 0.1, minY: y, maxX: 0.9, maxY: y + 0.05 });
  const garbled = [line('INGREDIENTS: SARDNES, WATR, SALT. CONTANS SRD', 0.2), line('MAY CONTN WHT AN SY.', 0.3)];

  it('counts an allergen found only in a reading of part of the photo', () => {
    const r = checkReadings(garbled, [{ label: 'Left half', lines: [line('INGREDIENTS: SARDINES, WATER, SALT.', 0.2), line('MAY CONTAIN WHEAT AND SOY.', 0.3)] }], ['fish', 'wheat']);
    expect(r.state).toBe('contains');
    expect(r.findings.map((f) => [f.key, f.level])).toEqual([['fish', 'red'], ['wheat', 'amber']]);
  });

  it('lets the whole photo decide when no reading finds anything, so a cut-off part never gives gray', () => {
    const whole = [line('INGREDIENTS: WATER, SALT', 0.2, 0.3)];
    const part = [line('INGREDIENTS: WATER, SALT', 0.2)];
    expect(checkAllergens(part, ['milk']).state).toBe('none-found');
    expect(checkReadings(whole, [{ label: 'Left half', lines: part }], ['milk']).state).toBe('check');
    expect(checkReadings([line('Net wt 3 oz', 0.5)], [{ label: 'Left half', lines: part }], ['milk']).state).toBe('no-list');
  });

  it('keeps a warning the whole photo read when a half cut its start off', () => {
    const whole = [line('INGREDIENTS: WALNUTS, SALT.', 0.2), line('PROCESSED ON EQUIPMENT THAT ALSO', 0.3), line('PROCESSES MILK, SOY, WHEAT.', 0.4)];
    const left = [line('INGREDIENTS: WALNUTS, SAL', 0.2), line('PROCESSED ON EQUIPMENT', 0.3), line('PROCESSES MILK, SOY, WHE/', 0.4)];
    const r = checkReadings(whole, [{ label: 'Left half', lines: left }], ['milk', 'tree_nuts', 'soybeans']);
    expect(r.findings.map((f) => [f.key, f.level, f.precautionaryOnly])).toEqual([
      ['tree_nuts', 'red', false], ['milk', 'amber', true], ['soybeans', 'amber', true],
    ]);
  });

  it('still counts an ingredient only a half could read, even when the whole photo has it in a warning', () => {
    const whole = [line('INGREDIENTS: M1K, SUGAR.', 0.2), line('MAY CONTAIN MILK, SOY.', 0.4)];
    const elsewhere = [line('INGREDIENTS: MILK, SUGAR.', 0.2), line('CONTAIN MILK, SOY.', 0.4)];
    expect(checkReadings(whole, [{ label: 'Left half', lines: elsewhere }], ['milk']).state).toBe('contains');
    // Another column at the same height.
    const beside = [line('MILK, SUGAR, CREAM, FLOUR', 0.4)];
    expect(checkReadings(whole, [{ label: 'Right half', lines: beside }], ['milk']).state).toBe('contains');
  });

  it('drops a probable misreading when another reading has the real name', () => {
    const r = checkReadings([line('INGREDIENTS: SUYBEAN', 0.2)], [{ label: 'Left half', lines: [line('SOYBEAN', 0.2)] }], ['soybeans']);
    expect(r.findings).toMatchObject([{ level: 'red', terms: ['soybean'], misreadOf: [] }]);
    expect(checkReadings([line('INGREDIENTS: WATER', 0.2)], [{ label: 'Left half', lines: [line('SUYBEAN', 0.2)] }], ['soybeans']).state).toBe('check');
  });

  it('keeps a term red when any reading has it plainly', () => {
    const r = checkReadings([line('INGREDIENTS: MILK', 0.2)], [{ label: 'Right half', lines: [line('MAY CONTAIN MILK.', 0.2)] }], ['milk']);
    expect(r.findings[0]).toMatchObject({ level: 'red', precautionaryOnly: false });
  });
});

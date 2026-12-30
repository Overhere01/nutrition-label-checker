import { checkNumbers, isLabelCalorieValue, type SanityIssue } from '../rules/sanity';
import type { NutrientField, NutritionFacts } from '../rules/types';
import { editDistance, fuzzyFindAll, maxEditsFor } from './fuzzy';
import { DECOYS, FIELDS, type FieldSpec, type Unit } from './labels';
import { parseOcrNumber } from './number';

export interface ParsedField {
  value: number;
  unit: Unit;
  /** 0..1: how sure the parser is that `value` is what the label says. */
  confidence: number;
  /** The text the field was read from, label through value. */
  raw: string;
  /** The %DV printed next to the value, when there is one. */
  percentDailyValue?: number;
  /** Why confidence was lowered, or how the value was recovered. */
  notes: string[];
}

export type ParsedFields = Partial<Record<NutrientField, ParsedField>>;

export interface ParseResult {
  fields: ParsedFields;
  /** Plain values for the rules engine. */
  facts: NutritionFacts;
  /** Fields the parser looked for and didn't find. */
  missing: NutrientField[];
  /** Sanity-check issues on the parsed values (they also lower field confidence). */
  issues: SanityIssue[];
}

/** Characters that may stand in for a digit in OCR output; see number.ts. */
const NUM = '[0-9OoIl|SB][0-9OoIl|SB.,/]*';
const UNIT = '((?:[Mm][Cc]|[Mm]|[Rr][Nn])?[Gg]|[Kk]?[Cc][Aa][Ll])';
const AMOUNT_AT_START = new RegExp(`^[\\s:;.,\\-=*~]*((?:[Ll]ess\\s*[Tt]han|<)\\s*)?(${NUM})\\s*${UNIT}?`);
const AMOUNT_AT_END = new RegExp(`(${NUM})\\s*${UNIT}?\\s*$`);
const PERCENT_AT_START = /^\s*([0-9OoIl|]{1,3})\s*%/;
/** Fat lines are printed in 0.5 g steps below 5 g (FDA rounding); every other gram line in whole grams. */
const HALF_GRAM_FIELDS = new Set<string>(['totalFatG', 'saturatedFatG', 'transFatG']);
/** "1.5g" read with the point as a space and the g as a 9: "1 5g", "1 59". */
const LOST_HALF = /^\s*5\s*([Gg9])(?![0-9])/;
/** How far past a label to look for its value when no other label comes first. */
const WINDOW = 50;

interface LabelHit {
  spec: FieldSpec | null; // null for decoys
  start: number; // in the normalized text
  end: number;
  distance: number;
}

interface Amount {
  value: number;
  unit: Unit | null;
  notes: string[];
  penalty: number;
  /** Characters consumed from the start of the window. */
  length: number;
  percentDailyValue?: number;
  /** When a trailing "9" was read as "g": the value as printed, in case the %DV says it was right. */
  asPrinted?: number;
  /** When the token ends in "3" or "8" with no unit: the value without it, in case the %DV says that digit was the "g". */
  withoutLastDigit?: number;
}

/**
 * Turns OCR text from a US Nutrition Facts panel into fields with confidence.
 * Label matching tolerates OCR misspellings, lost spaces and line breaks;
 * values tolerate look-alike characters (O for 0, l for 1, "rng" for "mg",
 * "9" for "g") and are cross-checked against the printed %DV.
 */
export function parseNutritionFacts(ocrText: string): ParseResult {
  return finalizeFields(readFields(ocrText));
}

/**
 * Reads fields from OCR text without the cross-field sanity checks. Use this, then
 * finalizeFields, when combining several OCR passes of one image (see merge.ts).
 */
export function readFields(ocrText: string): ParsedFields {
  const text = ocrText
    .normalize('NFKC')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, ' ');

  const hits = findLabels(text);
  const fields: ParsedFields = {};
  const twoColumn = isTwoColumn(text);
  const servingColumn = twoColumn ? servingColumnOf(text) : 1;

  for (let h = 0; h < hits.length; h++) {
    const hit = hits[h]!;
    const spec = hit.spec;
    if (!spec) continue;
    const prevEnd = h > 0 ? hits[h - 1]!.end : 0;
    const nextStart = h + 1 < hits.length ? hits[h + 1]!.start : text.length;
    const after = text.slice(hit.end, Math.min(nextStart, hit.end + WINDOW));
    const before = text.slice(Math.max(prevEnd, hit.start - 25), hit.start);

    const wideBefore = text.slice(Math.max(prevEnd, hit.start - 80), hit.start);
    const firstRead = readField(spec, before, after, wideBefore);
    if (!firstRead) continue;
    const parsed = twoColumn ? pickColumn(spec, firstRead, after, servingColumn) : firstRead;
    const labelNotes = hit.distance > 0 ? [`label matched with ${hit.distance} OCR error(s)`] : [];
    const confidence = 0.95 - 0.12 * hit.distance - parsed.penalty;
    const field: ParsedField = {
      value: parsed.value,
      unit: spec.unit,
      confidence,
      raw: parsed.fromBefore
        ? text.slice(hit.start - parsed.length, hit.end).trim()
        : text.slice(hit.start, hit.end + parsed.length).trim(),
      notes: [...labelNotes, ...parsed.notes],
    };
    if (parsed.percentDailyValue !== undefined) field.percentDailyValue = parsed.percentDailyValue;
    // A label can appear more than once ("COMPLETE PROTEIN" callouts, footers). The first is usually
    // the panel's; a later one replaces it only when the first read is weak and the later one clearly
    // surer (old labels repeat "Dietary Fiber 25g" in a footer table, which must not win).
    const existing = fields[spec.field];
    if (!existing || (existing.confidence < 0.8 && field.confidence > existing.confidence + 0.1)) fields[spec.field] = field;
  }

  readNotSignificant(text, fields);
  // A bare "19g" after "Serving size" may belong to the next row; a "(37g)" after a measure is surer.
  const serving = fields.servingSizeGrams;
  if (!serving || !serving.raw.includes('(')) readServingSizeFallback(text, fields);
  readDoubledServingUnit(fields);
  return fields;
}

/** One of these weighs far less than 100 g, unlike a cup or a container. */
const SMALL_ITEM = /\b(?:bars?|cookies?|crackers?|slices?|biscuits?|chips|tbsp|tsp|sticks?)\b/i;

/**
 * A "g" is sometimes read twice, as "9g": "(35g)" becomes "(359g)". A real serving can also end in 9
 * ("8 fl oz (249g)"), so this only acts when the size without the 9 still holds the label's fat, carbohydrate,
 * protein and calories. A small item is then corrected; anything else keeps its value, marked to check.
 */
function readDoubledServingUnit(fields: ParsedFields): void {
  const serving = fields.servingSizeGrams;
  if (!serving || !/\d{2}9\s*g\b/i.test(serving.raw) || !Number.isInteger(serving.value) || serving.value % 10 !== 9) return;
  const shorter = Math.floor(serving.value / 10);
  const { totalFatG, totalCarbohydrateG, proteinG, calories } = fields;
  if (!totalFatG || !totalCarbohydrateG || !proteinG || !calories) return;
  const facts = {
    servingSizeGrams: shorter,
    totalFatG: totalFatG.value,
    totalCarbohydrateG: totalCarbohydrateG.value,
    proteinG: proteinG.value,
    calories: calories.value,
  };
  if (checkNumbers(facts).some((i) => i.fields.includes('servingSizeGrams'))) return;
  serving.confidence -= 0.2;
  if (SMALL_ITEM.test(serving.raw)) {
    serving.notes.push(`read "${serving.value}g" as ${shorter}g: the "g" was probably read twice`);
    serving.value = shorter;
  } else {
    serving.notes.push(`may be ${shorter}g, with the "g" read twice`);
  }
}

/** Nutrients named in "Not a significant source of ..." and the words that name them, most specific first. */
const NOT_SIGNIFICANT_NAMES: [NutrientField, string[]][] = [
  ['addedSugarsG', ['addedsugars', 'addedsugar']],
  ['totalSugarsG', ['totalsugars', 'sugars']],
  ['saturatedFatG', ['saturatedfat', 'satfat']],
  ['transFatG', ['transfat']],
  ['cholesterolMg', ['cholesterol', 'cholest']],
  ['dietaryFiberG', ['dietaryfiber', 'fiber', 'fibre']],
  ['totalFatG', ['totalfat']],
  ['sodiumMg', ['sodium']],
  ['totalCarbohydrateG', ['totalcarbohydrate', 'totalcarb']],
  ['proteinG', ['protein']],
];

/**
 * The FDA's short format leaves out nutrients present in insignificant amounts and lists them in
 * "Not a significant source of saturated fat, trans fat, ...": each of those is declared as zero.
 */
function readNotSignificant(text: string, fields: ParsedFields): void {
  const { letters, map } = lettersOf(text);
  const phrase = 'notasignificantsourceof';
  const found = fuzzyFindAll(letters, phrase, 4).sort((a, b) => a.distance - b.distance)[0];
  if (!found) return;
  // The list ends at the footnote (* or %) or the ingredients; it is never long.
  const rawStart = map[found.end - 1]! + 1;
  const tail = text.slice(rawStart, rawStart + 180);
  const stop = tail.search(/[*%]|ingredients/i);
  const list = lettersOf(stop < 0 ? tail : tail.slice(0, stop)).letters;
  const claimed = new Uint8Array(list.length);
  for (const [field, names] of NOT_SIGNIFICANT_NAMES) {
    const m = names
      .flatMap((n) => fuzzyFindAll(list, n, maxEditsFor(n.length)))
      .filter((x) => !claimed.subarray(x.start, x.end).some(Boolean))
      .sort((a, b) => a.distance - b.distance || b.end - b.start - (a.end - a.start))[0];
    if (!m) continue;
    claimed.fill(1, m.start, m.end);
    if (fields[field]) continue;
    const unit = FIELDS.find((f) => f.field === field)!.unit;
    fields[field] = {
      value: 0,
      unit,
      confidence: 0.9 - 0.1 * found.distance - 0.1 * m.distance,
      raw: text.slice(map[found.start]!, rawStart + (stop < 0 ? tail.length : stop)).trim(),
      notes: ['listed as "not a significant source": declared as 0'],
    };
  }
}

/**
 * The serving size's gram amount is sometimes read away from its label ("1/4 cup (30g) Serving size",
 * or "Per 1 cup (40 g)" on Canadian labels). Take the first "(NN g)" after a household measure.
 */
function readServingSizeFallback(text: string, fields: ParsedFields): void {
  // Only after a measure ("3/4 cup cereal (55g)"), so stray "(52g)" text elsewhere doesn't count.
  const m = text.match(
    /\b(?:cups?|[t1lI]bsp|[t1lI]sp|tablespoons?|teaspoons?|slices?|pieces?|pcs|bars?|cookies?|crackers?|chips|pouch|packets?|package|pkg|cans?|bottles?|block|oz|tasse|scoops?|dates|container)\b[^()0-9]{0,12}\(\s*([0-9][0-9.,]*)\s*[Gg]\s*(?:[/)])/i,
  );
  if (!m) return;
  const num = parseOcrNumber(m[1]!);
  if (!num || num.value <= 0 || num.value > 1000) return;
  fields.servingSizeGrams = {
    value: num.value,
    unit: 'g',
    confidence: 0.78,
    raw: m[0],
    notes: ['serving size read from the first "(N g)" above the calories, away from its label'],
  };
}

function lettersOf(text: string): { letters: string; map: number[] } {
  let letters = '';
  const map: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (/[a-z]/i.test(text[i]!)) {
      letters += text[i]!.toLowerCase();
      map.push(i);
    }
  }
  return { letters, map };
}

/** Runs the sanity checks on a set of fields, lowers confidence where they fail, and builds the result. */
export function finalizeFields(input: ParsedFields): ParseResult {
  // Work on copies so the caller's fields keep their pre-sanity confidence.
  const fields: ParsedFields = {};
  for (const [k, f] of Object.entries(input) as [NutrientField, ParsedField][]) fields[k] = { ...f, notes: [...f.notes] };
  const facts: NutritionFacts = {};
  for (const [field, parsed] of Object.entries(fields) as [NutrientField, ParsedField][]) facts[field] = parsed.value;

  const issues = checkNumbers(facts);
  for (const issue of issues) {
    for (const f of issue.fields) {
      const parsed = fields[f];
      if (!parsed) continue;
      parsed.confidence -= issue.severity === 'error' ? 0.2 : 0.05;
      parsed.notes.push(`sanity: ${issue.code}`);
    }
  }
  for (const parsed of Object.values(fields)) {
    parsed.confidence = Math.round(Math.min(0.99, Math.max(0.05, parsed.confidence)) * 100) / 100;
  }

  const missing = FIELDS.map((s) => s.field).filter((f) => !fields[f]);
  return { fields, facts, missing, issues };
}

/** Finds every label in the text, decoys first, each claiming its letters so shorter labels can't reuse them. */
function findLabels(text: string): LabelHit[] {
  const { letters, map } = lettersOf(text);
  const claimed = new Uint8Array(letters.length);
  const free = (s: number, e: number) => {
    for (let i = s; i < e; i++) if (claimed[i]) return false;
    return true;
  };

  const hits: LabelHit[] = [];
  const groups: { spec: FieldSpec | null; aliases: string[] }[] = [
    ...DECOYS.map((d) => ({ spec: null, aliases: [d] })),
    ...FIELDS.map((spec) => ({ spec, aliases: spec.aliases })),
  ];
  for (const { spec, aliases } of groups) {
    const found = aliases
      .flatMap((alias) => fuzzyFindAll(letters, alias, maxEditsFor(alias.length)))
      .filter((m) => free(m.start, m.end))
      // Longest match wins unless its OCR errors outweigh the extra letters ("Total Carbohydrato"
      // is Total Carbohydrate with one error, not "Total Carb" followed by junk).
      .sort((a, b) => b.end - b.start - 3 * b.distance - (a.end - a.start - 3 * a.distance) || a.distance - b.distance);
    for (const m of found) {
      if (!free(m.start, m.end)) continue; // a better alias already took these letters
      claimed.fill(1, m.start, m.end);
      hits.push({ spec, start: map[m.start]!, end: map[m.end - 1]! + 1, distance: m.distance });
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

interface FieldRead extends Amount {
  fromBefore: boolean;
}

function readField(spec: FieldSpec, before: string, after: string, wideBefore: string): FieldRead | null {
  switch (spec.field) {
    case 'calories': {
      // The big calorie number often sits between "Amount per serving" and "Calories", so OCR puts it
      // on the line above: "Amount per serving 110 / Calories". A number right after the label wins;
      // otherwise that layout beats a number reached by skipping text after the label.
      const direct = readAmountAtStart(after, spec);
      const skippedJunk = direct?.notes.includes('skipped text between label and value') ?? false;
      if (direct && !skippedJunk) return { ...direct, fromBefore: false };
      const above = readAmountPerServing(wideBefore);
      if (above) return { ...above, fromBefore: true };
      return withSide(direct, false);
    }
    case 'servingSizeGrams':
      return withSide(readServingSize(after), false);
    case 'servingsPerContainer':
      // New labels print "8 servings per container" (number first); old ones "Servings Per Container 8".
      // Try the number before first: after the label on a new label is often the serving size ("2/3 cup").
      return withSide(readCount(before, 'end'), true) ?? withSide(readCount(after, 'start'), false);
    case 'addedSugarsG': {
      // New labels print "Includes 10g Added Sugars": the amount comes before the label, the %DV after.
      const fromBefore = /n?cl/i.test(before) ? readAmountAtEnd(before, spec) : null;
      if (fromBefore) {
        const pct = after.match(PERCENT_AT_START);
        if (pct) applyDailyValue(fromBefore, spec, pct[1]!);
        return { ...fromBefore, fromBefore: true };
      }
      return withSide(readAmountAtStart(after, spec), false) ?? withSide(readAmountAtEnd(before, spec), true);
    }
    default:
      return withSide(readAmountAtStart(after, spec), false);
  }
}

/**
 * Two-column labels: per serving and per container, or cereal alone and with milk.
 * Not "servings per container", which every label has.
 */
function isTwoColumn(text: string): boolean {
  const DV = String.raw`%\s*(?:DV|Daily\s*Value)\s*\*?`;
  return (
    new RegExp(`${DV}\\s*${DV}`, 'i').test(text) ||
    // Any s-word before it, so OCR spellings like "servirgs per container" don't count.
    /(?<!\bs\w{4,9}\s{0,2})\bper\s*(?:container|package|pkg)\b/i.test(text) ||
    /\bwith\s.{0,25}\bmilk\b/i.test(text) ||
    /\bas\s*prepared\b/i.test(text) ||
    hasTwoHeaders(text)
  );
}

/** Two "Per <measure>" headings after the serving size, at least one of them legible. */
function hasTwoHeaders(text: string): boolean {
  const headers = columnHeaders(text)?.headers ?? [];
  return headers.length >= 2 && headers.some((h) => h !== null);
}

/** Fields printed once on a two-column label, above the columns. */
const SHARED_FIELDS = new Set<string>(['servingSizeGrams', 'servingsPerContainer']);

/**
 * On a two-column label the first column is the one the label's serving refers to, and its values
 * are never larger than the second column's (a container holds at least one serving; milk only adds).
 * OCR may put the second column first on a row, or drop the first column's value altogether, so:
 * of two amounts take the smaller, and with only one, say it may be the wrong column.
 */
function pickColumn(spec: FieldSpec, read: FieldRead, after: string, column: 1 | 2): FieldRead {
  if (SHARED_FIELDS.has(spec.field) || read.fromBefore) return read;
  const estimated = (a: Amount) => a.notes.some((n) => n.startsWith('amount missing'));
  const second = readAmountAtStart(after.slice(read.length), spec);
  // Only a value right next to the first counts as its other column; one reached by skipping text
  // is usually the next row ("Protein 5g Vitamin D 4mcg").
  const usable =
    second &&
    !estimated(second) &&
    !second.notes.includes('skipped text between label and value') &&
    (spec.unit === 'kcal' || second.unit === spec.unit);
  if (!usable) {
    return {
      ...read,
      penalty: read.penalty + 0.3,
      notes: [...read.notes, 'two-column label: only one value read; it may be from the second column'],
    };
  }
  // The serving's column holds the smaller values when it comes first, the larger when it comes second.
  const wantSecond = column === 1 ? second.value < read.value : second.value > read.value;
  if (wantSecond && !estimated(read)) {
    return {
      ...second,
      fromBefore: false,
      length: read.length + second.length,
      penalty: second.penalty + 0.05,
      notes: [
        ...second.notes,
        `two-column label: took the ${column === 1 ? 'smaller' : 'larger'} value of ${read.value} and ${second.value}`,
      ],
    };
  }
  if (column === 2) {
    return { ...read, penalty: read.penalty + 0.3, notes: [...read.notes, 'two-column label: the serving is the second column, but this may be the first'] };
  }
  return { ...read, notes: [...read.notes, 'two-column label: first column'] };
}

const MEASURE_UNITS = 'cups?|pouch(?:es)?|packages?|packets?|containers?|bottles?|cans?|bars?|pieces?|slices?|tbsp|tsp|oz|bowls?|servings?|biscuits?|cookies?|crackers?|chips|scoops?|sticks?|links?|patt(?:y|ies)';
/** "1 pouch" → "1 pouch"; "2/3 cup cereal" → "2/3 cup"; "pouch" → "pouch". */
function measureKey(text: string): { num: string; unit: string } | null {
  const m = text.match(new RegExp(`(?:([0-9][0-9/.]*|[½¼¾⅓⅔])\\s*)?(${MEASURE_UNITS})\\b`, 'i'));
  if (!m) return null;
  return { num: m[1] ?? '', unit: m[2]!.toLowerCase().replace(/(?:es|s)$/, '') };
}

/**
 * Which column the label's serving is. Usually the first, but "Serving size 1 pouch" with columns
 * "Per cup | Per pouch", or "2/3 cup" with "Per 1/3 cup | Per 2/3 cup", puts it second.
 */
function servingColumnOf(text: string): 1 | 2 {
  const found = columnHeaders(text);
  if (!found || found.headers.length < 2) return 1;
  const { want, headers } = found;
  const same = (h: { num: string; unit: string } | null) =>
    h !== null && h.unit === want.unit && (h.num === want.num || (!h.num && (want.num === '' || want.num === '1')));
  return !same(headers[0]!) && same(headers[1]!) ? 2 : 1;
}

/**
 * The serving size's measure and the "Per <measure>" column headings after it. A heading whose
 * measure OCR garbled ("Per sup") is kept as null so the column order stays right.
 */
function columnHeaders(text: string): { want: { num: string; unit: string }; headers: ({ num: string; unit: string } | null)[] } | null {
  const serving = text.match(/serv\w*\.?\s*size:?\s*(.{0,30}?)\(/i);
  const want = serving ? measureKey(serving[1]!) : null;
  if (!want) return null;
  const start = (serving!.index ?? 0) + serving![0].length;
  const headers: ({ num: string; unit: string } | null)[] = [];
  // Lookahead, so "Per Per sup" yields "Per sup" too.
  for (const m of text.slice(start, start + 200).matchAll(/\bper\s+(?=((?:[0-9][0-9/.]*\s*|[½¼¾⅓⅔]\s*)?[a-z]+))/gi)) {
    const words = m[1]!;
    if (/^per$/i.test(words) || /^(?:serving|container|day)/i.test(words)) continue;
    const key = measureKey(words);
    if (key?.unit === 'serving') continue;
    headers.push(key);
  }
  return { want, headers };
}

function withSide(a: Amount | null, fromBefore: boolean): FieldRead | null {
  return a ? { ...a, fromBefore } : null;
}

function readAmountAtStart(window: string, spec: FieldSpec): Amount | null {
  let offset = 0;
  let match = window.match(AMOUNT_AT_START);
  let skipped = false;
  // A word starting with a look-alike letter ("ohydrato") is junk, not a number.
  if (match && !/[0-9]/.test(match[2]!) && !match[3]) match = null;
  if (!match) {
    // Junk between label and value: take the first digit within reach.
    const firstDigit = window.slice(0, 20).search(/[0-9]/);
    if (firstDigit < 0) return null;
    offset = firstDigit;
    match = window.slice(offset).match(AMOUNT_AT_START);
    if (!match) return null;
    skipped = true;
  }
  const rest = window.slice(offset + match[0].length);
  // "Total Fat 10%": the amount is gone and only the %DV survived.
  // (Not the "% Daily Value" heading that often follows "Calories 230".)
  // A number with a unit ("1.5g %") is an amount even when a stray % follows it.
  if (spec.dailyValue && !match[3] && /^\s*%(?!\s*[Dd]a)/.test(rest)) {
    return dailyValueOnly(spec, match[2]!, offset + match[0].length + 1);
  }
  // Calories have no %DV, so "Calories 30% less fat" is a claim, not the calorie count.
  // (The window may end at the "% Daily Value" heading, leaving a bare "%": that's not a claim.)
  if (spec.unit === 'kcal' && /^\s*%\s*(?![Dd][AaVv])[A-Za-z]/.test(rest)) return null;

  // OCR often misspells "Less than" ("Loss than", "Loss Ban"), which lands it in the skipped text.
  const fuzzyLessThan = skipped && looksLikeLessThan(window.slice(0, offset));
  const amount = toAmount(match[2]!, match[3], spec, Boolean(match[1]) || fuzzyLessThan);
  if (!amount) return null;
  amount.length = offset + match[0].length;
  if (skipped) {
    // Skipping words ("Calories Vitamin D 0mcg") usually lands on another row's number.
    amount.penalty += !fuzzyLessThan && /[a-z]{3,}/i.test(window.slice(0, offset)) ? 0.25 : 0.1;
    amount.notes.push(fuzzyLessThan ? `read "${window.slice(0, offset).trim()}" as "less than"` : 'skipped text between label and value');
  }
  let after = rest;
  // The value regex may already have eaten the gap, so check for it on either side.
  const gap = /\s$/.test(match[0]) || /^\s/.test(rest);
  const lostHalf = gap && !amount.unit && HALF_GRAM_FIELDS.has(spec.field) ? rest.match(LOST_HALF) : null;
  if (lostHalf && Number.isInteger(amount.value) && amount.value < 5) {
    // Below 5 g, fat is printed in 0.5 g steps, so a lone "5g" after the number is the ".5g".
    amount.value += 0.5;
    amount.unit = 'g';
    amount.notes = amount.notes.filter((n) => n !== 'no unit after the value');
    amount.notes.push(`read "${match[2]} ${lostHalf[0].trim()}" as ${amount.value}g (decimal point lost)`);
    amount.penalty += 0.1 - 0.15;
    amount.length += lostHalf[0].length;
    after = rest.slice(lostHalf[0].length);
  }
  // Calories have no %DV: "Calories 280 440 %DV" is two columns, not 280 at 440%.
  const pct = spec.unit === 'kcal' ? null : after.match(PERCENT_AT_START);
  if (pct) {
    applyDailyValue(amount, spec, pct[1]!);
    amount.length += pct[0].length;
  }
  return amount;
}

/** "Amount per serving 110" before the Calories label: the calorie number OCR grouped with the line above. */
const AMOUNT_PER_SERVING = /amount\s*\S{1,4}\s*serv\w*[\s:]*([0-9OoIl|][0-9OoIl|,]*)(?![0-9.%])/i;
function readAmountPerServing(window: string): Amount | null {
  const match = window.match(AMOUNT_PER_SERVING);
  if (!match || !/[0-9]/.test(match[1]!)) return null;
  const num = parseOcrNumber(match[1]!);
  if (!num) return null;
  const notes = ['calories read from the "Amount per serving" line above the label'];
  if (num.substitutions) notes.push(`read look-alike characters in "${match[1]}" as digits`);
  return {
    value: num.value,
    unit: 'kcal',
    notes,
    penalty: 0.08 + 0.08 * num.substitutions,
    length: window.length - (match.index ?? 0) - match[0].length + match[1]!.length,
  };
}

/** True for OCR spellings of "less than" such as "Loss than" or "Loss Ban" (within 3 edits). */
function looksLikeLessThan(text: string): boolean {
  const letters = text.toLowerCase().replace(/[^a-z]/g, '');
  return letters.length >= 5 && letters.length <= 10 && editDistance(letters, 'lessthan') <= 3;
}

function readAmountAtEnd(window: string, spec: FieldSpec): Amount | null {
  const match = window.match(AMOUNT_AT_END);
  if (!match) return null;
  const amount = toAmount(match[1]!, match[2], spec, false);
  if (amount) amount.length = window.length - (match.index ?? 0);
  return amount;
}

function toAmount(token: string, unitText: string | undefined, spec: FieldSpec, lessThan: boolean): Amount | null {
  const notes: string[] = [];
  let penalty = 0;
  const allLookalike = !/[0-9]/.test(token);
  let unit = normalizeUnit(unitText);
  if (unitText && /rn/i.test(unitText)) {
    notes.push(`read "${unitText}" as "mg"`);
    penalty += 0.05;
  }
  // A lone "O" or "l" is only a number when a unit follows it ("Og", "lmg").
  if (allLookalike && !unit) return null;

  let num = parseOcrNumber(token);
  let asPrinted: number | undefined;
  // "8g" is often read as "89": with no unit after a gram line, a trailing 9 is probably the g.
  if (!unit && spec.unit === 'g' && /[0-9OoIl|]9$/.test(token)) {
    const stripped = parseOcrNumber(token.slice(0, -1));
    if (stripped) {
      asPrinted = num?.value;
      num = stripped;
      unit = 'g';
      penalty += 0.2;
      notes.push(`read trailing "9" in "${token}" as "g"`);
    }
  }
  if (!num) return null;
  if (num.substitutions > 0) {
    penalty += 0.08 * num.substitutions;
    notes.push(`read look-alike characters in "${token}" as digits`);
  }
  // "22g" is also read as "223" or "228". Only the %DV can tell, so keep the shorter reading for applyDailyValue.
  let withoutLastDigit: number | undefined;
  if (!unit && spec.unit === 'g' && /[0-9OoIl|][38]$/.test(token)) withoutLastDigit = parseOcrNumber(token.slice(0, -1))?.value;
  // A table rule after the calories ("160|") is read as a digit: 1601. Labels round calories (steps of 5
  // up to 50, then 10), so a value no label can print loses its last digit when what's left is one.
  if (spec.unit === 'kcal' && !isLabelCalorieValue(num.value) && /[0-9OoIl|]{3,}$/.test(token)) {
    const shorter = parseOcrNumber(token.slice(0, -1));
    if (shorter && shorter.value >= 10 && isLabelCalorieValue(shorter.value)) {
      notes.push(`"${token}" isn't a calorie value a label can print; read it as ${shorter.value} (last character a table line)`);
      penalty += 0.15;
      num = shorter;
    }
  }

  if (spec.unit === 'g' || spec.unit === 'mg') {
    if (!unit) {
      penalty += 0.15;
      notes.push('no unit after the value');
    } else if (unit !== spec.unit) {
      penalty += 0.25;
      notes.push(`unit "${unitText}" is unusual here; kept the number as ${spec.unit}`);
    }
  } else if (spec.unit === 'kcal' && unit && unit !== 'kcal') {
    penalty += 0.25;
    notes.push(`unit "${unitText}" is unusual for calories`);
  }

  let value = num.value;
  if (lessThan) {
    value = num.value / 2;
    penalty += 0.05;
    notes.push(`"less than ${num.value}" recorded as ${value}`);
  }
  const amount: Amount = { value, unit, notes, penalty, length: 0 };
  if (asPrinted !== undefined) amount.asPrinted = asPrinted;
  if (withoutLastDigit !== undefined && !lessThan) amount.withoutLastDigit = withoutLastDigit;
  return amount;
}

function normalizeUnit(u: string | undefined): Unit | null {
  if (!u) return null;
  const s = u.toLowerCase().replace('rn', 'm');
  if (s === 'g') return 'g';
  if (s === 'mg') return 'mg';
  if (s === 'cal' || s === 'kcal') return 'kcal';
  return null; // mcg: not a unit any parsed field uses
}

/** Uses the printed %DV to confirm the amount, or to replace a misread one. */
function applyDailyValue(amount: Amount, spec: FieldSpec, pctToken: string): void {
  const pct = parseOcrNumber(pctToken);
  if (!pct) return;
  amount.percentDailyValue = pct.value;
  if (!spec.dailyValue) return;
  const implied = (pct.value / 100) * spec.dailyValue;
  const rounding = spec.unit === 'mg' ? 10 : 1;
  const tolerance = 0.01 * spec.dailyValue + 0.1 * implied + rounding;
  const agrees = (v: number) => Math.abs(v - implied) <= tolerance;
  if (amount.asPrinted !== undefined && !agrees(amount.value) && agrees(amount.asPrinted)) {
    // The %DV says the trailing 9 was a real digit and only the unit was lost.
    amount.value = amount.asPrinted;
    amount.notes = amount.notes.filter((n) => !n.startsWith('read trailing'));
    amount.notes.push('no unit after the value');
    amount.penalty -= 0.05;
  }
  if (amount.withoutLastDigit !== undefined && !agrees(amount.value) && agrees(amount.withoutLastDigit)) {
    // The %DV says the last digit was the "g" ("223 8%" is 22g at 8%).
    amount.notes = amount.notes.filter((n) => n !== 'no unit after the value');
    amount.notes.push(`read the last digit of ${amount.value} as "g": ${amount.withoutLastDigit}g matches ${pct.value}% DV`);
    amount.value = amount.withoutLastDigit;
    amount.unit = 'g';
    amount.penalty += 0.1 - 0.15;
  }
  if (agrees(amount.value)) {
    amount.penalty -= 0.04;
    return;
  }
  amount.penalty += 0.25;
  amount.notes.push(`%DV ${pct.value}% implies about ${round(implied)} ${spec.unit}, not ${amount.value}`);
}

function dailyValueOnly(spec: FieldSpec, pctToken: string, length: number): Amount | null {
  const pct = parseOcrNumber(pctToken);
  if (!pct || !spec.dailyValue) return null;
  const value = round((pct.value / 100) * spec.dailyValue);
  return {
    value,
    unit: spec.unit,
    notes: [`amount missing; estimated from ${pct.value}% DV`],
    penalty: 0.55,
    length,
    percentDailyValue: pct.value,
  };
}

function readServingSize(window: string): Amount | null {
  const span = window.slice(0, 60);
  const inParens = span.match(/\(\s*([0-9OoIl|][0-9OoIl|.,]*)\s*([Gg]|[Mm][Ll])?\s*\)/);
  const bare = span.match(/([0-9OoIl|][0-9OoIl|.,]*)\s*([Gg]|[Mm][Ll])\b/);
  const match = inParens ?? bare;
  if (!match) return null;
  let token = match[1]!;
  const notes: string[] = [];
  let penalty = inParens ? 0 : 0.05;
  let unit = match[2]?.toLowerCase();
  if (!unit) {
    if (!/9$/.test(token) || token.length < 2) return null;
    token = token.slice(0, -1);
    unit = 'g';
    penalty += 0.2;
    notes.push(`read trailing "9" in "${match[1]}" as "g"`);
  }
  const num = parseOcrNumber(token);
  if (!num) return null;
  if (num.substitutions) {
    penalty += 0.08 * num.substitutions;
    notes.push(`read look-alike characters in "${token}" as digits`);
  }
  if (unit === 'ml') {
    penalty += 0.1;
    notes.push('serving size is in mL; treated as grams');
  }
  return { value: num.value, unit: 'g', notes, penalty, length: (match.index ?? 0) + match[0].length };
}

function readCount(window: string, side: 'start' | 'end'): Amount | null {
  const re =
    side === 'start'
      ? /^[\s:]*(?:[Aa]bout|[Aa]pprox\.?|[Aa]bt\.?)?\s*([0-9OoIl|][0-9OoIl|.,]*)/
      : /([0-9OoIl|][0-9OoIl|.,]*)\s*$/;
  const match = window.match(re);
  if (!match) return null;
  if (!/[0-9]/.test(match[1]!)) return null;
  // A fraction ("2/3 cup") is a serving size, not a count.
  if (side === 'start' && /^\s*\//.test(window.slice(match[0].length))) return null;
  const num = parseOcrNumber(match[1]!);
  if (!num) return null;
  const notes = num.substitutions ? [`read look-alike characters in "${match[1]}" as digits`] : [];
  return {
    value: num.value,
    unit: 'count',
    notes,
    penalty: 0.08 * num.substitutions,
    length: side === 'start' ? match[0].length : window.length - (match.index ?? 0),
  };
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}

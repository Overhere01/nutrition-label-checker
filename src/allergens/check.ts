/**
 * The allergen check on what was read from a photo, ported from the Food Allergen Scanner app
 * (AllergenCheck.swift, ScanResult.swift and Matcher.ingredientStatement). It is a reading aid: there is
 * no "safe" result, and anything that makes the reading doubtful turns "none found" into "check carefully".
 */
import dictionary from './allergen_synonyms.json';
import { ALLERGENS, type AllergenKey } from './allergens';
import { Matcher, tokens, type Dictionary } from './matcher';
import { likelyAllergenWords } from './misreads';

/** One line of text read from the photo (Vision), with its lowest confidence and bounds (0..1, origin top-left). */
export interface TextLine {
  text: string;
  confidence: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export { ALLERGENS, type AllergenKey } from './allergens';

/**
 * Lines at or below this confidence make the result amber. Vision's line confidences are coarse (mostly 0.3,
 * 0.5 or 1.0); the allergen app counts only those below 0.5, but on a real ingredient photo a 0.5 line held
 * "W.oat" for "Wheat", so 0.5 counts as hard to read here (docs/decisions.md).
 */
export const LOW_CONFIDENCE = 0.5;
/** Text this close to the photo's edge may be cut off. */
export const EDGE_MARGIN = 0.01;

export interface Finding {
  key: AllergenKey;
  name: string;
  /** The words as read, such as "whey" or "hheat". */
  terms: string[];
  /** Terms that are amber on their own: after a may-contain cue, or flagged (refined oil, misread, dairy claim). */
  amberTerms: string[];
  level: 'red' | 'amber';
  /** Only found after "may contain", "made in a facility", ... */
  precautionaryOnly: boolean;
  /**
   * Terms found outside the ingredient list (a badge, a claim, or list text the reading put out of order). Never
   * dropped: they make the allergen amber when the list itself doesn't name it.
   */
  outsideTerms: string[];
  /** Found only outside the ingredient list, so it is amber. */
  onlyOutside: boolean;
  /** Set when no dictionary term was found, only words one letter from these ("suybean" → "soybean"), so it is amber. */
  misreadOf: string[];
  notes: string[];
  /** Some term is amber for a reason no note explains (a misread, a refined oil, a claim). */
  unexplained: boolean;
}

export type ReadingWarning = { kind: 'no-text' } | { kind: 'low-confidence'; lines: number } | { kind: 'cut-off' };

/**
 * contains: at least one plain match (red). check: only amber matches, or reading problems (amber).
 * none-found: none of the chosen allergens in the ingredient list read (gray, never "safe").
 * no-list: no ingredient list in the photo and nothing found, so nothing was really checked.
 */
export type AllergenState = 'contains' | 'check' | 'none-found' | 'no-list';

export interface AllergenResult {
  state: AllergenState;
  findings: Finding[];
  warnings: ReadingWarning[];
  /** Whether an "Ingredients" heading was found; without one every line was checked. */
  foundHeading: boolean;
  /** Indices of the lines that were checked. */
  checked: number[];
}

/** Notes for dictionary flags that need more than "check carefully" to make sense. "{term}" is the word as read. */
const FLAG_NOTES: Record<string, string> = {
  coconut_tree_nut_review:
    'The label lists coconut as a tree nut. The FDA stopped counting coconut as a tree nut in 2025, so many people ' +
    'with a tree nut allergy can eat it. Check with your doctor if you react to coconut.',
  negated_claim_review:
    'The label names it in a \u201cdoes not contain\u201d or \u201cfree from\u201d statement. That\u2019s the maker\u2019s claim, ' +
    'so check it, and check the ingredients for it too.',
  usually_contains: '\u201c{term}\u201d is usually made with this allergen, but not always.',
  ambiguous_albumin_source: '\u201c{term}\u201d usually comes from eggs, but it can also come from milk or blood.',
};

let matcher: Matcher | null = null;
const getMatcher = () => (matcher ??= new Matcher(dictionary as Dictionary));

const HEADING = /(?:^\s*\W*|[^a-z])(ingredients?)\s*[:;]|^\s*\W*(ingredients?)\b/i;
const DECLARATION = /^\s*\W*(contains\b|may (also )?contain|(made|produced|processed|manufactured|packaged) (in|on)|allergens?\b|allergy\b)/i;

/** Where the word "Ingredients" starts in a heading line, else null. */
function headingAt(line: string): number | null {
  const m = HEADING.exec(line);
  if (!m) return null;
  const word = m[1] ?? m[2]!;
  return m.index + m[0].toLowerCase().lastIndexOf(word.toLowerCase());
}

/**
 * The ingredient statement, where matches count in full: from the "Ingredients" heading on, plus any earlier line that declares
 * allergens ("Contains...", "May contain...", "Made in a facility..."). Without a heading, every line. The other
 * lines are still checked by checkAllergens, as amber only, so text is never dropped silently.
 */
export function ingredientStatement(lines: string[]): { lines: string[]; indices: number[]; foundHeading: boolean } {
  const start = lines.findIndex((l) => headingAt(l) !== null);
  if (start < 0) return { lines, indices: lines.map((_, i) => i), foundHeading: false };
  const kept: string[] = [];
  const indices: number[] = [];
  lines.forEach((line, i) => {
    if (i < start) {
      if (DECLARATION.test(line)) (kept.push(line), indices.push(i));
    } else {
      kept.push(i === start ? line.slice(headingAt(line)!) : line);
      indices.push(i);
    }
  });
  return { lines: kept, indices, foundHeading: true };
}

/**
 * Joins lines the way the label prints them: labels wrap mid-sentence, so lines are joined with a space and a
 * "may contain" cue covers the wrapped lines up to the label's own period. A line ending in a hyphenated word
 * keeps its line break, so the matcher rejoins the word ("WH-" + "EAT").
 */
export function joinLines(lines: string[]): string {
  let text = '';
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (!text) text = line;
    else text += (/[\p{L}\p{N}]-$/u.test(text) ? '\n' : ' ') + line;
  }
  return text;
}

/**
 * Shared-equipment wordings the matcher doesn't know as "may contain" ("processed on equipment that also processes milk").
 * They get one it does know put in front, since matcher.ts must keep giving matcher.py's answers.
 * A "Contains" after it starts a new sentence, in case the period wasn't read, so its allergens stay plain.
 */
const SHARED = /\b(equipment|facility|facilities)\s+(that|which)\s+(also\s+)?(process|make|handle|produce|use|package|manufacture)/gi;
const markShared = (text: string) =>
  text.replace(SHARED, 'on shared equipment $&').replace(/(on shared equipment [^.;]*?)(\bcontains\b)/gi, '$1. $2');

const unique = <T>(xs: T[]) => [...new Set(xs)];

/** Checks the ingredient list read from a photo for the chosen allergens. */
export function checkAllergens(read: TextLine[], chosen: readonly AllergenKey[]): AllergenResult {
  const statement = ingredientStatement(read.map((l) => l.text));
  const result = getMatcher().match(markShared(joinLines(statement.lines)));
  const flagged = new Set(result.amber.filter(([, f]) => f.length).map(([t]) => t));

  // The rest of the photo's text, checked too, so nothing read is dropped silently (see Finding.outsideTerms).
  const inStatement = new Set(statement.indices);
  const rest = read.filter((_, i) => !inStatement.has(i)).map((l) => l.text);
  const outside = rest.length ? getMatcher().match(markShared(joinLines(rest))) : null;

  const findings: Finding[] = [];
  for (const { key, name } of ALLERGENS) {
    if (!chosen.includes(key)) continue;
    const contains = result.contains[key] ?? [];
    const mayContain = result.may_contain[key] ?? [];
    const outsideTerms = unique([...(outside?.contains[key] ?? []), ...(outside?.may_contain[key] ?? [])]);
    if (!contains.length && !mayContain.length && !outsideTerms.length) continue;
    const red = new Set(contains.filter((t) => !flagged.has(t)));
    const terms = unique([...contains, ...mayContain]);
    const reasons = result.amber.filter(([t]) => terms.includes(t)).flatMap(([t, flags]) => flags.map((f) => FLAG_NOTES[f]?.replace('{term}', t)));
    findings.push({
      key, name,
      terms: terms.length ? terms : outsideTerms,
      amberTerms: (terms.length ? terms : outsideTerms).filter((t) => !red.has(t)),
      level: red.size ? 'red' : 'amber',
      precautionaryOnly: contains.length === 0 && mayContain.length > 0,
      outsideTerms,
      onlyOutside: terms.length === 0,
      misreadOf: [],
      notes: unique(reasons.filter((n) => n !== undefined)),
      unexplained: reasons.includes(undefined),
    });
  }
  findings.push(...misreadFindings(read, chosen.filter((key) => !findings.some((f) => f.key === key))));
  findings.sort((a, b) => (a.level === b.level ? 0 : a.level === 'red' ? -1 : 1));

  // Reading problems count only in the part that was checked.
  const checked = statement.indices.map((i) => read[i]!);
  const warnings: ReadingWarning[] = [];
  if (!read.some((l) => tokens(l.text).length)) warnings.push({ kind: 'no-text' });
  const low = checked.filter((l) => l.confidence <= LOW_CONFIDENCE).length;
  if (low) warnings.push({ kind: 'low-confidence', lines: low });
  if (checked.some((l) => l.minX < EDGE_MARGIN || l.minY < EDGE_MARGIN || l.maxX > 1 - EDGE_MARGIN || l.maxY > 1 - EDGE_MARGIN)) {
    warnings.push({ kind: 'cut-off' });
  }

  // Red beats amber beats gray; reading problems turn gray into amber, never red into amber.
  const hasList = statement.foundHeading || read.some((l) => DECLARATION.test(l.text));
  const state: AllergenState = findings.some((f) => f.level === 'red')
    ? 'contains'
    : findings.length
      ? 'check'
      : !hasList
        ? 'no-list'
        : warnings.length
          ? 'check'
          : 'none-found';
  return { state, findings, warnings, foundHeading: statement.foundHeading, checked: statement.indices };
}

/** Allergens named only by a word the reader probably got one letter wrong, anywhere in the text read. */
function misreadFindings(read: TextLine[], keys: readonly AllergenKey[]): Finding[] {
  const words = unique(tokens(joinLines(read.map((l) => l.text)))).filter((w) => !getMatcher().knows(w));
  const likely = words.flatMap((read) => likelyAllergenWords(read).map((match) => ({ read, ...match })));
  return ALLERGENS.filter(({ key }) => keys.includes(key)).flatMap(({ key, name }) => {
    const found = likely.filter((l) => l.key === key);
    if (!found.length) return [];
    const terms = found.map((l) => l.read);
    return [{
      key, name, terms, amberTerms: terms, level: 'amber' as const, precautionaryOnly: false, outsideTerms: [], onlyOutside: false,
      misreadOf: unique(found.map((l) => l.word)), notes: [], unexplained: false,
    }];
  });
}

/** A reading of a full-height part of the photo (browser version): x is relative to that part, y to the whole photo. */
export interface PartReading {
  label: string;
  lines: TextLine[];
}

/** Whether a part's line is the same printed line as one read from the whole photo: same height, at least half its words. */
function sameLine(part: TextLine, whole: TextLine): boolean {
  const overlap = Math.min(part.maxY, whole.maxY) - Math.max(part.minY, whole.minY);
  if (overlap * 2 < Math.min(part.maxY - part.minY, whole.maxY - whole.minY)) return false;
  const words = tokens(part.text);
  const inWhole = new Set(tokens(whole.text));
  return words.filter((w) => inWhole.has(w)).length * 2 >= words.length;
}

/**
 * What a part adds to the whole photo's findings. A part can cut "on equipment that also processes milk" down to
 * "processes milk", which looks like an ingredient. So when the whole photo names an allergen only in such a warning,
 * the part's copy of those lines doesn't count for it; the allergen anywhere else in the part still does.
 */
function partFindings(part: TextLine[], whole: TextLine[], main: AllergenResult, chosen: readonly AllergenKey[]): Finding[] {
  return checkAllergens(part, chosen).findings.flatMap((f) => {
    const inWarning = main.findings.find((m) => m.key === f.key && m.precautionaryOnly);
    if (f.level !== 'red' || !inWarning) return [f];
    const warning = whole.filter((l) => checkAllergens([l], [f.key]).findings.length > 0);
    return checkAllergens(part.filter((l) => !warning.some((w) => sameLine(l, w))), [f.key]).findings;
  });
}

/**
 * Checks the whole photo's reading plus readings of parts of it, and merges them. Tesseract reads a photo with
 * columns or several panels as one block and garbles it; reading each half on its own recovers much of that
 * (docs/decisions.md). An allergen found in any reading counts, red if any reading has it plainly. Reading
 * warnings, the heading and "none found" or "no list" come from the whole photo only, since a part can cut the
 * list off: a part never turns a result gray.
 */
export function checkReadings(whole: TextLine[], parts: readonly PartReading[], chosen: readonly AllergenKey[]): AllergenResult {
  const main = checkAllergens(whole, chosen);
  if (!parts.length) return main;
  const all = [main.findings, ...parts.map((p) => partFindings(p.lines, whole, main, chosen))];
  const findings: Finding[] = [];
  for (const { key } of ALLERGENS) {
    const every = all.flatMap((fs) => fs.filter((f) => f.key === key));
    if (!every.length) continue;
    // A probable misreading only counts when no reading has the allergen's real name.
    const named = every.filter((f) => !f.misreadOf.length);
    const found = named.length ? named : every;
    const red = new Set(found.flatMap((f) => f.terms.filter((t) => !f.amberTerms.includes(t))));
    const terms = unique(found.flatMap((f) => f.terms));
    findings.push({
      key,
      name: found[0]!.name,
      terms,
      amberTerms: terms.filter((t) => !red.has(t)),
      level: found.some((f) => f.level === 'red') ? 'red' : 'amber',
      precautionaryOnly: found.every((f) => f.precautionaryOnly),
      outsideTerms: unique(found.flatMap((f) => f.outsideTerms)),
      onlyOutside: found.every((f) => f.onlyOutside),
      misreadOf: unique(found.flatMap((f) => f.misreadOf)),
      notes: unique(found.flatMap((f) => f.notes)),
      unexplained: found.some((f) => f.unexplained),
    });
  }
  findings.sort((a, b) => (a.level === b.level ? 0 : a.level === 'red' ? -1 : 1));
  const state: AllergenState = findings.some((f) => f.level === 'red') ? 'contains' : findings.length ? 'check' : main.state;
  return { ...main, state, findings };
}


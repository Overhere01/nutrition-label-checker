/**
 * TypeScript port of the Food Allergen Scanner's reference matcher (allergen-data/scripts/matcher.py, also ported
 * to Swift in that project's AllergenMatcher package). Greedy longest-phrase match of dictionary terms over
 * normalized tokens, with "may contain" scoping and a narrow list of scanner misreads.
 *
 * Phrases don't span list separators unless the term has punctuation there, and allergens named after a negation
 * ("contains none of", "free from") are flagged 'negated_claim_review' (amber), as in matcher.py.
 *
 * It must give the same output as matcher.py on every product in that project's text test set:
 * check with `npx tsx eval/allergens/parity.ts <path to food-allergen-scanner>`. Keep the ports in step.
 */

/** One dictionary row (allergen_synonyms.json). Overrides have no allergen: they suppress a match. */
export interface DictionaryRow {
  term: string;
  allergen?: string;
  /** More allergens the food is made with (custard: milk, and also eggs). */
  also?: string[];
  flags?: string[];
}
export interface Dictionary {
  terms: DictionaryRow[];
  overrides: DictionaryRow[];
}

/** What the matcher found in one piece of label text. Same shape as matcher.py's output. */
export interface MatchResult {
  /** Allergen → terms found as ingredients or in a "Contains" statement, in text order, as read. */
  contains: Record<string, string[]>;
  /** Allergen → terms found after a precautionary cue such as "may contain" or "made in a facility". */
  may_contain: Record<string, string[]>;
  /** Every matched term that carries a flag (refined oil, misread correction, dairy claim, ...), in text order. */
  amber: [term: string, flags: string[]][];
}

/** (What the scanner may read, what the label likely says). Same list and rules as matcher.py. */
export const OCR_CONFUSIONS: [bad: string, good: string][] = [
  ['hh', 'wh'], ['vv', 'w'], ['rn', 'm'], ['cl', 'd'], ['ii', 'u'], ['1', 'l'], ['0', 'o'], ['5', 's'],
];
const OCR_MIN_LEN = 4;

const PRECAUTION = new RegExp(
  '(may contain|may also contain|traces? of|produced in a facility|manufactured in a facility|processed in a facility|' +
    'made in a facility|packaged in a facility|made on (shared|the same) equipment|on shared equipment|' +
    'processed on (shared|the same)|manufactured on (shared|the same)|same facility|shares equipment)',
  'g',
);
const NOT_PRECAUTION =
  /^(may contain (one or more|any|up to|less than|\d|either|the following|some|soybean|canola|cottonseed|palm|corn|sunflower|annatto)|traces? of (lime|minerals?))/;
const HYPHEN_BREAK = /([\p{L}\p{N}_])-\s*\n\s*([\p{L}\p{N}_])/gu;
const SENTENCE_SPLIT = /[.;\n]|(?<=\))\s*(?=[A-Z])/g;
/** Combining marks, dropped after NFKD (Python: unicodedata.combining(c) != 0). */
const COMBINING = /\p{Mn}/gu;

/** Lowercase, NFKD, drop combining marks, and join words split by a hyphenated line break. */
export function normalize(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(COMBINING, '').replace(HYPHEN_BREAK, '$1$2');
}

/** Runs of ASCII letters and digits in the normalized text. */
export function tokens(s: string): string[] {
  return normalize(s).match(/[a-z0-9]+/g) ?? [];
}

/**
 * List separators. A dictionary phrase may not span one ("Soy, Milk" is soy and milk, not "soy milk") unless the
 * dictionary term has punctuation at that point itself ("tree nuts (coconut)"). Apostrophes and hyphens still join words.
 */
const SEPARATOR = /[,;:()[\]]/;

/** Tokens of normalized text, each token's start, and whether each gap between neighbouring tokens holds a separator. */
function tokenSpans(s: string): { tokens: string[]; starts: number[]; gaps: boolean[] } {
  const ms = [...s.matchAll(/[a-z0-9]+/g)];
  return {
    tokens: ms.map((m) => m[0]),
    starts: ms.map((m) => m.index),
    gaps: ms.slice(1).map((b, i) => SEPARATOR.test(s.slice(ms[i]!.index + ms[i]![0].length, b.index))),
  };
}

/**
 * Negation: "contains none of the following: milk, egg...", "free of/from ...", "does not contain ...". Allergens
 * named after such a cue are claims, flagged 'negated_claim_review' (amber): never dropped, never plain red. The
 * claim runs to the end of its sentence, to a closing bracket it sits inside, or to a plain "contains".
 */
const NEGATION = /\b(contains? none of|(does|do|will) not contain|contains? no\b(?!\s+(more|less)\b)|free[\s-]+(of|from)\b|made without\b)/g;
const AFFIRM = /\bcontains?\b(?!\s+(no|none)\b)/g;

function negatedSpans(s: string): [start: number, end: number][] {
  const spans: [number, number][] = [];
  let pos = 0;
  for (;;) {
    NEGATION.lastIndex = pos;
    const c = NEGATION.exec(s);
    if (!c) return spans;
    const cueEnd = c.index + c[0].length;
    AFFIRM.lastIndex = cueEnd;
    const a = AFFIRM.exec(s);
    let end = a ? a.index : s.length;
    let depth = 0;
    for (let j = cueEnd; j < end; j++) {
      if (s[j] === '(' || s[j] === '[') depth++;
      else if (s[j] === ')' || s[j] === ']') {
        depth--;
        if (depth < 0) {
          end = j;
          break;
        }
      }
    }
    spans.push([c.index, end]);
    pos = Math.max(end, cueEnd);
  }
}

/** Like Python's re.split: the pieces between matches. */
function split(s: string, re: RegExp): string[] {
  const pieces: string[] = [];
  let start = 0;
  for (const m of s.matchAll(re)) {
    pieces.push(s.slice(start, m.index));
    start = m.index + m[0].length;
  }
  pieces.push(s.slice(start));
  return pieces;
}

function bracketDepth(s: string): number {
  let depth = 0;
  for (const c of s) {
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
  }
  return depth;
}

interface Entry {
  /** Empty for an override. */
  allergens: string[];
  flags: string[];
  exact: boolean;
}

export class Matcher {
  private readonly index = new Map<string, Entry>();
  private readonly maxLength: number;
  private readonly vocabulary = new Set<string>();
  /** Token sequence → which of its gaps may hold a separator (some dictionary entry has punctuation there). */
  private readonly gapsAllowed = new Map<string, boolean[]>();

  constructor(dictionary: Dictionary) {
    let maxLength = 1;
    const put = (seq: string[], allergens: string[], flags: string[], exact: boolean, gaps: boolean[]) => {
      if (!seq.length) return;
      const key = seq.join(' ');
      const current = this.index.get(key);
      if (!current || (exact && !current.exact)) this.index.set(key, { allergens, flags, exact });
      const before = this.gapsAllowed.get(key) ?? gaps;
      this.gapsAllowed.set(key, gaps.map((g, k) => before[k]! || g));
      maxLength = Math.max(maxLength, seq.length);
    };
    // Terms first, then overrides, as in matcher.py: the order decides which entry wins a shared token sequence.
    for (const [isTerm, rows] of [[true, dictionary.terms], [false, dictionary.overrides]] as const) {
      for (const row of rows) {
        const { tokens: t, gaps } = tokenSpans(normalize(row.term));
        const allergens = isTerm && row.allergen ? [row.allergen, ...(row.also ?? [])] : [];
        const flags = row.flags ?? [];
        put(t, allergens, flags, true, gaps);
        const last = t[t.length - 1];
        if (last && last.length > 3) {
          // naive plural/singular variant
          put([...t.slice(0, -1), last.endsWith('s') ? last.slice(0, -1) : `${last}s`], allergens, flags, false, gaps);
        }
      }
    }
    this.maxLength = maxLength;
    for (const key of this.index.keys()) for (const w of key.split(' ')) this.vocabulary.add(w);
  }

  /** Whether a normalized word is part of any dictionary term. */
  knows(word: string): boolean {
    return this.vocabulary.has(word);
  }

  /** The single dictionary word a scanner-garbled token most likely stands for, else null. */
  ocrFix(w: string): string | null {
    if (this.vocabulary.has(w) || w.length < OCR_MIN_LEN) return null;
    const candidates = new Set<string>();
    for (const [bad, good] of OCR_CONFUSIONS) {
      for (let k = w.indexOf(bad); k !== -1; k = w.indexOf(bad, k + 1)) {
        const c = w.slice(0, k) + good + w.slice(k + bad.length);
        if (this.vocabulary.has(c)) candidates.add(c);
      }
    }
    return candidates.size === 1 ? [...candidates][0]! : null;
  }

  /** Greedy longest-phrase match over the tokens of normalized text. Reports each match with the text as read. */
  private scan(s: string): { term: string; allergens: string[]; flags: string[]; negated: boolean }[] {
    const { tokens: tk, starts, gaps } = tokenSpans(s);
    const negated = negatedSpans(s);
    const fixed = tk.map((w) => this.ocrFix(w));
    const ct = tk.map((w, i) => fixed[i] ?? w);
    const hits = [];
    let i = 0;
    while (i < ct.length) {
      let matched = false;
      for (let L = Math.min(this.maxLength, ct.length - i); L > 0; L--) {
        const key = ct.slice(i, i + L).join(' ');
        const entry = this.index.get(key);
        if (!entry) continue;
        const allowed = this.gapsAllowed.get(key)!;
        if (gaps.slice(i, i + L - 1).some((sep, k) => sep && !allowed[k])) continue;
        let flags = entry.flags;
        if (fixed.slice(i, i + L).some((f) => f !== null)) flags = [...new Set([...flags, 'ocr_variant'])].sort();
        const at = starts[i]!;
        hits.push({ term: tk.slice(i, i + L).join(' '), allergens: entry.allergens, flags, negated: negated.some(([a, b]) => a <= at && at < b) });
        i += L;
        matched = true;
        break;
      }
      if (!matched) i++;
    }
    return hits;
  }

  match(text: string): MatchResult {
    const out: MatchResult = { contains: {}, may_contain: {}, amber: [] };
    const found: { kind: 'contains' | 'may_contain'; term: string; allergens: string[]; flags: string[]; negated: boolean }[] = [];
    // Split into sentences; anything from a precautionary cue to the end of its sentence is "may contain".
    for (const sentence of split(normalize(text), SENTENCE_SPLIT)) {
      let cue: number | null = null;
      for (const c of sentence.matchAll(PRECAUTION)) {
        if (bracketDepth(sentence.slice(0, c.index)) <= 0 && !NOT_PRECAUTION.test(sentence.slice(c.index))) {
          cue = c.index;
          break;
        }
      }
      const parts: [string, keyof Pick<MatchResult, 'contains' | 'may_contain'>][] =
        cue === null ? [[sentence, 'contains']] : [[sentence.slice(0, cue), 'contains'], [sentence.slice(cue), 'may_contain']];
      for (const [segment, kind] of parts) {
        for (const hit of this.scan(normalize(segment))) if (hit.allergens.length) found.push({ kind, ...hit });
      }
    }
    // Red or amber is decided by term text, so a negated term whose text also appears as a plain ingredient
    // ("Milk, sugar. Free from peanuts and milk.") keeps no claim flag: that allergen is red.
    const plain = new Set(found.filter((h) => !h.flags.length && !h.negated).map((h) => h.term));
    for (const { kind, term, allergens, negated, flags: own } of found) {
      let flags = own;
      for (const allergen of allergens) (out[kind][allergen] ??= []).push(term);
      if (negated && !plain.has(term)) flags = [...new Set([...flags, 'negated_claim_review'])].sort();
      if (flags.length) out.amber.push([term, flags]);
    }
    return out;
  }
}

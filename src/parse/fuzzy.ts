export interface FuzzyMatch {
  /** Start index in the searched text (inclusive). */
  start: number;
  /** End index in the searched text (exclusive). */
  end: number;
  /** Edit distance between the pattern and text[start, end). */
  distance: number;
}

/**
 * Approximate substring search (Sellers' algorithm): every place where
 * `pattern` occurs in `text` with at most `maxDistance` edits (insertions,
 * deletions, substitutions). Overlapping hits are collapsed to the best one.
 * Results are sorted by start.
 */
export function fuzzyFindAll(text: string, pattern: string, maxDistance: number): FuzzyMatch[] {
  const m = pattern.length;
  const n = text.length;
  if (m === 0) return [];
  // prev[i] / cur[i]: distance of pattern[0, i) ending at text position j; starts[i]: where that alignment began.
  let prev = new Array<number>(m + 1);
  let prevStart = new Array<number>(m + 1);
  let cur = new Array<number>(m + 1);
  let curStart = new Array<number>(m + 1);
  for (let i = 0; i <= m; i++) {
    prev[i] = i;
    prevStart[i] = 0;
  }
  const raw: FuzzyMatch[] = [];
  for (let j = 1; j <= n; j++) {
    cur[0] = 0;
    curStart[0] = j;
    const tc = text[j - 1];
    for (let i = 1; i <= m; i++) {
      const sub = prev[i - 1]! + (pattern[i - 1] === tc ? 0 : 1);
      const del = prev[i]! + 1; // skip a text char
      const ins = cur[i - 1]! + 1; // skip a pattern char
      if (sub <= del && sub <= ins) {
        cur[i] = sub;
        curStart[i] = prevStart[i - 1]!;
      } else if (ins <= del) {
        cur[i] = ins;
        curStart[i] = curStart[i - 1]!;
      } else {
        cur[i] = del;
        curStart[i] = prevStart[i]!;
      }
    }
    if (cur[m]! <= maxDistance) raw.push({ start: curStart[m]!, end: j, distance: cur[m]! });
    [prev, cur] = [cur, prev];
    [prevStart, curStart] = [curStart, prevStart];
  }
  // Collapse overlapping hits: keep the lowest distance, then the longest span.
  const out: FuzzyMatch[] = [];
  for (const hit of raw) {
    const last = out[out.length - 1];
    if (last && hit.start < last.end) {
      if (hit.distance < last.distance || (hit.distance === last.distance && hit.end - hit.start > last.end - last.start)) {
        out[out.length - 1] = hit;
      }
    } else {
      out.push(hit);
    }
  }
  return out;
}

/** Allowed edits for a label of this many letters: short labels must match exactly. */
export function maxEditsFor(length: number): number {
  if (length < 5) return 0;
  if (length < 11) return 1;
  if (length < 15) return 2;
  return 3;
}

/** Levenshtein distance between two strings. */
export function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length]!;
}

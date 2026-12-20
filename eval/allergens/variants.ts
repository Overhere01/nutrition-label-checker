/**
 * Experiment: which image clean-up helps Tesseract read ingredient photos? Reads each photo several ways,
 * caches the lines (eval/out/allergen-variants.json), and scores each way and some ways of choosing between them.
 *
 *   npx tsx eval/allergens/variants.ts   (CODES= / EXCLUDE= a JSON file of product codes to use or skip;
 *                                         VOCAB= a JSON list of ingredient words for choosing between readings)
 */
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALLERGENS, checkAllergens, checkReadings, type TextLine } from '../../src/allergens/check';
import { Matcher, type Dictionary } from '../../src/allergens/matcher';
import { cropPixels, grayToPixels, resize, rotate90, toGray, unsharpMask, type Gray, type Pixels } from '../../src/image/filters';
import { createOcr } from '../ocr/ocr';

const DIR = join(process.cwd(), 'eval', 'real', 'off', 'ingredients');
const CACHE = join(process.cwd(), 'eval', 'out', 'allergen-variants.json');
const KEYS = ALLERGENS.map((a) => a.key);

/** Contrast stretch between the 1st and 99th percentile. */
function stretch(g: Gray): Gray {
  const s = Float32Array.from(g.data).sort();
  const lo = s[Math.floor(s.length * 0.01)]!, hi = s[Math.floor(s.length * 0.99)]!;
  const k = 255 / Math.max(1, hi - lo);
  return { ...g, data: g.data.map((v) => Math.max(0, Math.min(255, (v - lo) * k))) };
}

/** Sauvola adaptive threshold: black text, white paper, whatever the local lighting. */
function sauvola(g: Gray, k = 0.2, win = Math.round(Math.max(g.width, g.height) / 40)): Gray {
  const { width: w, height: h, data } = g;
  const S = new Float64Array((w + 1) * (h + 1)), Q = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let rs = 0, rq = 0;
    for (let x = 0; x < w; x++) {
      const v = data[y * w + x]!;
      rs += v; rq += v * v;
      S[(y + 1) * (w + 1) + x + 1] = S[y * (w + 1) + x + 1]! + rs;
      Q[(y + 1) * (w + 1) + x + 1] = Q[y * (w + 1) + x + 1]! + rq;
    }
  }
  const r = Math.max(3, win >> 1);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const n = (y1 - y0) * (x1 - x0);
      const a = (y1 * (w + 1) + x1), b = (y0 * (w + 1) + x1), c = (y1 * (w + 1) + x0), d = (y0 * (w + 1) + x0);
      const mean = (S[a]! - S[b]! - S[c]! + S[d]!) / n;
      const sd = Math.sqrt(Math.max(0, (Q[a]! - Q[b]! - Q[c]! + Q[d]!) / n - mean * mean));
      out[y * w + x] = data[y * w + x]! > mean * (1 + k * (sd / 128 - 1)) ? 255 : 0;
    }
  }
  return { width: w, height: h, data: out };
}

/** Light text on a dark background: invert so Tesseract sees dark on light. */
function darkOnLight(g: Gray): Gray {
  let sum = 0;
  for (const v of g.data) sum += v;
  return sum / g.data.length < 110 ? { ...g, data: g.data.map((v) => 255 - v) } : g;
}

const crop = cropPixels;

export const VARIANTS: Record<string, (p: Pixels) => Pixels> = {
  top: (p) => crop(p, 0, 0, 1, 0.55),
  middle: (p) => crop(p, 0, 0.25, 1, 0.75),
  bottom: (p) => crop(p, 0, 0.45, 1, 1),
  left: (p) => crop(p, 0, 0, 0.55, 1),
  right: (p) => crop(p, 0.45, 0, 1, 1),
  plain: (p) => p,
  stretch: (p) => grayToPixels(darkOnLight(stretch(toGray(p)))),
  sharpen: (p) => grayToPixels(unsharpMask(darkOnLight(stretch(toGray(p))), 1.5, 1)),
  sauvola: (p) => grayToPixels(sauvola(darkOnLight(toGray(p)))),
  'sauvola-1.5x': (p) => grayToPixels(sauvola(resize(darkOnLight(toGray(p)), 1.5))),
  cw: (p) => grayToPixels(rotate90(toGray(p), true)),
  ccw: (p) => grayToPixels(rotate90(toGray(p), false)),
};

async function load(path: string): Promise<Pixels> {
  const img = await loadImage(readFileSync(path));
  const scale = Math.min(1, 2000 / Math.max(img.width, img.height));
  const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
  const ctx = createCanvas(w, h).getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  return { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
}

const entries: { code: string; productName: string; image: string; ingredientsText: string }[] = JSON.parse(readFileSync(join(DIR, 'set.json'), 'utf8'));
const codes: string[] | null = process.env.CODES ? JSON.parse(readFileSync(process.env.CODES, 'utf8')) : null;
const exclude: string[] = process.env.EXCLUDE ? JSON.parse(readFileSync(process.env.EXCLUDE, 'utf8')) : [];
const set = entries.filter((e) => (!codes || codes.includes(e.code)) && !exclude.includes(e.code));
const cache: Record<string, Record<string, TextLine[]>> = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : {};
const ocr = await createOcr('tesseract');
const t0 = Date.now();
for (const e of set) {
  const todo = Object.keys(VARIANTS).filter((v) => !cache[e.code]?.[v]);
  if (!todo.length) continue;
  const pixels = await load(join(DIR, 'images', e.image));
  for (const v of todo) (cache[e.code] ??= {})[v] = await ocr.readLines!(VARIANTS[v]!(pixels));
  writeFileSync(CACHE, JSON.stringify(cache));
  process.stderr.write('.');
}
await ocr.terminate();
process.stderr.write(` ${Math.round((Date.now() - t0) / 1000)} s\n`);

const matcher = new Matcher(JSON.parse(readFileSync(join(process.cwd(), 'src', 'allergens', 'allergen_synonyms.json'), 'utf8')) as Dictionary);
const truth = new Map(set.map((e) => { const t = matcher.match(e.ingredientsText); return [e.code, new Set(Object.keys({ ...t.contains, ...t.may_contain }))]; }));
const total = [...truth.values()].reduce((n, s) => n + s.size, 0);

/** Scores a choice of lines per photo: allergens found, false alarms, and what someone with one allergen sees. */
function score(name: string, pick: (code: string) => TextLine[]) {
  let found = 0, falseAlarm = 0, grayMiss = 0, grayAbsent = 0;
  for (const e of set) {
    const lines = pick(e.code), inText = truth.get(e.code)!;
    for (const k of KEYS) {
      const r = checkAllergens(lines, [k]);
      const hit = r.findings.some((f) => f.key === k);
      if (inText.has(k)) { if (hit) found++; else if (r.state === 'none-found') grayMiss++; }
      else { if (hit) falseAlarm++; else if (r.state === 'none-found') grayAbsent++; }
    }
  }
  console.log(`${name.padEnd(28)} found ${String(found).padStart(3)}/${total}  false alarms ${String(falseAlarm).padStart(3)}  missed shown gray ${grayMiss}  gray when absent ${grayAbsent}`);
}

const VOCAB = new Set<string>(JSON.parse(readFileSync(process.env.VOCAB ?? '/dev/null', 'utf8') || '[]'));
/** How much a reading looks like an ingredient list: words found in a vocabulary of ingredient words. */
export function quality(lines: TextLine[]): number {
  let q = 0;
  for (const l of lines) for (const w of l.text.toLowerCase().match(/[a-z]{3,}/g) ?? []) if (VOCAB.has(w)) q++;
  return q;
}

console.log(`${set.length} photos, ${total} allergens in their typed lists`);
for (const v of Object.keys(VARIANTS)) score(v, (c) => cache[c]![v]!);
const choose = (vs: string[]) => (c: string) => vs.map((v) => cache[c]![v]!).reduce((a, b) => (quality(b) > quality(a) ? b : a));
score('best of plain/stretch', choose(['plain', 'stretch']));
score('best of plain/sauvola', choose(['plain', 'sauvola']));
score('best of plain/sharpen', choose(['plain', 'sharpen']));
score('best of plain/turned', choose(['plain', 'cw', 'ccw']));
score('best of plain/sauvola/turned', choose(['plain', 'sauvola', 'cw', 'ccw']));
score('best of all', choose(Object.keys(VARIANTS)));
score('best of plain/tiles', choose(['plain', 'top', 'middle', 'bottom', 'left', 'right']));
score('best of plain/stretch/tiles', choose(['plain', 'stretch', 'top', 'middle', 'bottom', 'left', 'right']));
score('oracle: union plain+tiles', (c) => ['plain', 'top', 'middle', 'bottom', 'left', 'right'].flatMap((v) => cache[c]![v]!));
score('oracle: union of all', (c) => Object.values(cache[c]!).flat());

/** Checks each reading on its own and merges: found in any reading counts; "none found" only if every reading says so. */
function scoreMerged(name: string, readings: (code: string) => TextLine[][]) {
  let found = 0, falseAlarm = 0, grayMiss = 0, grayAbsent = 0, reads = 0;
  for (const e of set) {
    const rs = readings(e.code), inText = truth.get(e.code)!;
    reads += rs.length;
    for (const k of KEYS) {
      const results = rs.map((lines) => checkAllergens(lines, [k]));
      const hit = results.some((r) => r.findings.some((f) => f.key === k));
      const gray = !hit && results.every((r) => r.state === 'none-found');
      if (inText.has(k)) { if (hit) found++; else if (gray) grayMiss++; }
      else { if (hit) falseAlarm++; else if (gray) grayAbsent++; }
    }
  }
  console.log(`${name.padEnd(28)} found ${String(found).padStart(3)}/${total}  false alarms ${String(falseAlarm).padStart(3)}  missed shown gray ${grayMiss}  gray when absent ${grayAbsent}  reads/photo ${(reads / set.length).toFixed(1)}`);
}
console.log('--- merged results');
const R = (vs: string[]) => (c: string) => vs.map((v) => cache[c]![v]!);
const noHeading = (c: string) => !cache[c]!.plain!.some((l) => /ingredient/i.test(l.text));
scoreMerged('plain', R(['plain']));
scoreMerged('plain+stretch', R(['plain', 'stretch']));
scoreMerged('plain+5 tiles', R(['plain', 'top', 'middle', 'bottom', 'left', 'right']));
scoreMerged('plain+left/right', R(['plain', 'left', 'right']));
scoreMerged('plain+top/bottom', R(['plain', 'top', 'bottom']));
scoreMerged('plain+4 halves', R(['plain', 'top', 'bottom', 'left', 'right']));
scoreMerged('plain+stretch+4 halves', R(['plain', 'stretch', 'top', 'bottom', 'left', 'right']));
scoreMerged('tiles only if no heading', (c) => (noHeading(c) ? R(['plain', 'top', 'middle', 'bottom', 'left', 'right'])(c) : R(['plain'])(c)));
scoreMerged('halves only if no heading', (c) => (noHeading(c) ? R(['plain', 'top', 'bottom', 'left', 'right'])(c) : R(['plain'])(c)));

console.log('--- as built (checkReadings)');
for (const [name, parts] of [['plain', []], ['plain+left/right', ['left', 'right']], ['plain+4 halves', ['top', 'bottom', 'left', 'right']]] as [string, string[]][]) {
  let found = 0, falseAlarm = 0, grayMiss = 0, grayAbsent = 0;
  for (const e of set) {
    const c = cache[e.code]!, inText = truth.get(e.code)!;
    for (const k of KEYS) {
      const r = checkReadings(c.plain!, parts.map((v) => ({ label: v, lines: c[v]! })), [k]);
      const hit = r.findings.some((f) => f.key === k);
      if (inText.has(k)) { if (hit) found++; else if (r.state === 'none-found') grayMiss++; }
      else { if (hit) falseAlarm++; else if (r.state === 'none-found') grayAbsent++; }
    }
  }
  console.log(`${name.padEnd(28)} found ${String(found).padStart(3)}/${total}  false alarms ${String(falseAlarm).padStart(3)}  missed shown gray ${grayMiss}  gray when absent ${grayAbsent}`);
}

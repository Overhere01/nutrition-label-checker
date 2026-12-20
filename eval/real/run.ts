/**
 * Runs the full read pipeline (OCR + sharpen/vote + parser) on real Open Food Facts photos
 * fetched by fetch-off.ts, and scores the fields that passed its ground-truth filter.
 *
 *   npm run eval:real            # OCR_ENGINE=vision|tesseract to pick the engine
 */
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Pixels } from '../../src/image/filters';
import { readLabel, type ReadLabelOptions, type ReadLabelResult } from '../../src/ocr/pipeline';
import { readOptionsFor } from '../../src/ocr/engines';
import { cacheEnabled, cachedRecognize } from '../ocr/cache';
import type { NutrientField } from '../../src/rules/types';
import { createOcr, defaultEngine } from '../ocr/ocr';
import { scoreSample, type SampleScore } from '../ocr/score';
import type { RealTruth } from './fetch-off';

const DIR = join(process.cwd(), 'eval', 'real', 'off');
const MAX_EDGE = 2000;
const TRUSTED = 0.8;

if (!existsSync(join(DIR, 'truth.json'))) {
  console.error('No photos yet. Run: npx tsx eval/real/fetch-off.ts 80');
  process.exit(1);
}
const allTruths: RealTruth[] = JSON.parse(readFileSync(join(DIR, 'truth.json'), 'utf8'));
/**
 * Main set: US/Canada barcodes (GS1 prefixes 000-139) with at least one non-zero value.
 * Others are imports whose selected photo is often the foreign label, or water (all zeros).
 * ALL=1 scores every product.
 */
const isUsBarcode = (code: string) => Number(code.padStart(13, '0').slice(0, 3)) <= 139;
const hasNonZero = (t: RealTruth) => Object.entries(t.facts).some(([k, v]) => k !== 'servingSizeGrams' && v !== 0);
/** Hand audit (audit.json): fixes OFF values that disagree with the photo, drops unreadable photos. */
const audit: {
  corrections: Record<string, { verdict: string; facts: Partial<Record<NutrientField, number>> }>;
  exclude: Record<string, string>;
} = JSON.parse(readFileSync(join(process.cwd(), 'eval', 'real', 'audit.json'), 'utf8'));
const useAudit = !process.env.RAW;
let corrected = 0;
const truths = (process.env.ALL ? allTruths : allTruths.filter((t) => isUsBarcode(t.code) && hasNonZero(t)))
  .filter((t) => !(useAudit && t.code in audit.exclude))
  .map((t) => {
    const fix = useAudit ? audit.corrections[t.code] : undefined;
    if (!fix) return t;
    corrected += Object.keys(fix.facts).length;
    return { ...t, facts: { ...t.facts, ...fix.facts } };
  });

async function load(path: string): Promise<Pixels> {
  const img = await loadImage(readFileSync(path));
  const scale = Math.min(1, MAX_EDGE / Math.max(img.width, img.height));
  const w = Math.round(img.width * scale);
  const h = Math.round(img.height * scale);
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h);
  return { width: w, height: h, data: d.data };
}

interface RealRun {
  code: string;
  productName: string;
  width: number;
  height: number;
  ms: number;
  result: ReadLabelResult;
  score: SampleScore;
  /** OCR text of each pass, for diagnosing misses. */
  texts: string[];
}

const engine = defaultEngine();
console.log(`OCR engine: ${engine}; ${truths.length} of ${allTruths.length} photos${process.env.ALL ? '' : ' (US barcodes, non-zero values; ALL=1 for every photo)'}`);
console.log(useAudit ? `audit: ${corrected} OFF values corrected from the photos, ${Object.keys(audit.exclude).length} photo(s) excluded (RAW=1 to skip)` : 'raw OFF values, no audit');
/** The engine's reading options, as the apps use them (src/ocr/engines.ts); READ_OPTIONS='{...}' overrides. */
const readOptions = { ...readOptionsFor(engine), ...(process.env.READ_OPTIONS ? JSON.parse(process.env.READ_OPTIONS) as ReadLabelOptions : {}) };
console.log(`read options: ${JSON.stringify(readOptions)}`);
// CONCURRENCY=n reads n photos at once, each with its own OCR engine (Tesseract is single-threaded).
const concurrency = Math.max(1, Number(process.env.CONCURRENCY ?? 1));
const ocrs = await Promise.all(Array.from({ length: concurrency }, () => createOcr(engine)));
// Reuses OCR text for pixels seen before, so a parser change re-scores in seconds (OCR_CACHE=0 to skip).
const stats = { hits: 0, misses: 0 };
const t00 = Date.now();
const runs: RealRun[] = new Array(truths.length);
let next = 0;
try {
  await Promise.all(ocrs.map(async (ocr) => {
    const cached = cachedRecognize(engine, ocr.recognizePixels, stats);
    while (next < truths.length) {
      const i = next++;
      const t = truths[i]!;
      const pixels = await load(join(DIR, 'images', t.image));
      const t0 = Date.now();
      const texts: string[] = [];
      const result = await readLabel(pixels, async (p) => {
        const text = await cached.recognize(p);
        texts.push(text);
        return text;
      }, readOptions);
      runs[i] = { code: t.code, productName: t.productName, width: pixels.width, height: pixels.height, ms: Date.now() - t0, result, score: scoreSample(t.facts, result), texts };
      if (process.env.PROGRESS) process.stderr.write(`${runs.filter(Boolean).length}/${truths.length}\r`);
    }
  }));
} finally {
  await Promise.all(ocrs.map((o) => o.terminate()));
}
const cached = { stats };

console.log(`OCR cache: ${cached.stats.hits} reused, ${cached.stats.misses} new${cacheEnabled() ? '' : ' (off)'}; total ${((Date.now() - t00) / 1000).toFixed(0)} s`);
const all = runs.flatMap((r) => r.score.fields.map((f) => ({ ...f, code: r.code, name: r.productName })));
const count = (s: string) => all.filter((f) => f.status === s).length;
const pct = (n: number, d: number) => `${Math.round((100 * n) / Math.max(1, d))}%`;
console.log(`\nfields: ${count('correct')}/${all.length} correct (${pct(count('correct'), all.length)}), ${count('wrong')} wrong, ${count('missing')} missing`);
console.log(`wrong at ≥${TRUSTED}: ${all.filter((f) => f.status === 'wrong' && f.confidence! >= TRUSTED).length}`);
const perfect = runs.filter((r) => r.score.correct === r.score.total).length;
console.log(`photos read perfectly: ${perfect}/${runs.length}; blurry (3 passes): ${runs.filter((r) => r.result.passes.length > 1).length}`);
console.log(`time per photo: median ${runs.map((r) => r.ms).sort((a, b) => a - b)[Math.floor(runs.length / 2)]} ms${cached.stats.hits ? ' (some OCR reused from the cache; OCR_CACHE=0 for real timings)' : ''}`);

console.log('\nfield                 correct   wrong  missing');
const fields = [...new Set(all.map((f) => f.field))] as NutrientField[];
for (const field of fields) {
  const fs = all.filter((f) => f.field === field);
  const c = fs.filter((f) => f.status === 'correct').length;
  console.log(`${field.padEnd(20)} ${`${c}/${fs.length}`.padStart(8)} ${pct(c, fs.length).padStart(5)} ${String(fs.filter((f) => f.status === 'wrong').length).padStart(6)} ${String(fs.filter((f) => f.status === 'missing').length).padStart(8)}`);
}

// Confidence calibration: how often is a value right at each confidence level?
console.log('\nconfidence   read   correct');
for (const [lo, hi] of [[0.9, 1.01], [0.8, 0.9], [0.6, 0.8], [0, 0.6]] as const) {
  const fs = all.filter((f) => f.confidence !== null && f.confidence >= lo && f.confidence < hi);
  console.log(`${`${lo}-${Math.min(1, hi)}`.padEnd(10)} ${String(fs.length).padStart(6)}   ${pct(fs.filter((f) => f.status === 'correct').length, fs.length).padStart(6)}`);
}

console.log('\nwrong values (expected → got @ confidence):');
for (const f of all.filter((f) => f.status === 'wrong')) console.log(`  ${f.code} ${f.name.slice(0, 30).padEnd(30)} ${f.field}: ${f.expected} → ${f.got} @ ${f.confidence}`);

mkdirSync(join(process.cwd(), 'eval', 'out'), { recursive: true });
writeFileSync(join(process.cwd(), 'eval', 'out', `real-off-${engine}${process.env.ALL ? '-all' : ''}.json`), JSON.stringify(runs, null, 2) + '\n');
console.log(`\nfull run: eval/out/real-off-${engine}${process.env.ALL ? '-all' : ''}.json`);

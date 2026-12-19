/**
 * Downloads real US Nutrition Facts photos and their per-serving values from Open Food Facts
 * into eval/real/off/ (gitignored: images are CC-BY-SA, data ODbL; see attribution.json).
 *
 *   npx tsx eval/real/fetch-off.ts [total=100]
 *
 * Adds to what is already there until the set holds `total` products. Products already kept, or
 * rejected before (skipped.json), are not requested again, and progress is saved after each product.
 * Only US/Canada barcodes (GS1 prefixes 000-139) are requested: the eval scores only those.
 *
 * Values are crowd-entered, so only per-serving values that look typed from a label are kept as
 * ground truth: each number must fit FDA label rounding. Products stored per 100 g often still carry
 * the label's per-serving values; values derived from non-US per-100 g data are rarely round and get
 * dropped, so they can't count against the OCR. "As prepared" values are ignored.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isLabelCalorieValue } from '../../src/rules/sanity';
import type { NutritionFacts } from '../../src/rules/types';

const UA = 'nutrition-label-checker-eval/0.1 (offline OCR benchmark)';
const OUT = join(process.cwd(), 'eval', 'real', 'off');
const TARGET = Number(process.argv[2] ?? 100);
/** Search pages of 50, by popularity. */
const MAX_PAGES = 80;

export interface RealTruth {
  code: string;
  productName: string;
  image: string;
  imageUrl: string;
  /** Per-serving values that passed the label-rounding filter. */
  facts: NutritionFacts;
  /** Fields present on OFF but dropped as not label-like, with the raw value. */
  dropped: Record<string, number>;
  lastModified: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** fetch, retrying connection failures (timeouts, resets) with a growing wait. */
async function fetchRetry(url: string): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetch(url, { headers: { 'User-Agent': UA } });
    } catch (err) {
      if (attempt >= 5) throw err;
      process.stderr.write(`  connection failed (${(err as Error).message}), retrying in ${10 * (attempt + 1)} s\n`);
      await sleep(10_000 * (attempt + 1));
    }
  }
}
async function getJson(url: string): Promise<any> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetchRetry(url);
    if (res.status === 404) return null; // not a food product, or gone
    if (res.status === 429) {
      // Rate limited: back off a full minute, longer on repeats.
      process.stderr.write(`  rate limited, waiting ${60 * (attempt + 1)} s\n`);
      await sleep(60_000 * (attempt + 1));
      continue;
    }
    if (res.ok && (res.headers.get('content-type') ?? '').includes('json')) return res.json();
    await sleep(5000 * (attempt + 1));
  }
  throw new Error(`failed: ${url}`);
}

const multipleOf = (v: number, step: number) => Math.abs(v / step - Math.round(v / step)) < 1e-6;
/** FDA rounding for each field, per 21 CFR 101.9. Returns the label value or null if v can't be one. */
const RULES: { field: keyof NutritionFacts; off: string; toUnit: number; ok: (v: number) => boolean }[] = [
  { field: 'calories', off: 'energy-kcal_serving', toUnit: 1, ok: isLabelCalorieValue },
  { field: 'totalFatG', off: 'fat_serving', toUnit: 1, ok: (v) => (v < 5 ? multipleOf(v, 0.5) : multipleOf(v, 1)) },
  { field: 'saturatedFatG', off: 'saturated-fat_serving', toUnit: 1, ok: (v) => (v < 5 ? multipleOf(v, 0.5) : multipleOf(v, 1)) },
  { field: 'transFatG', off: 'trans-fat_serving', toUnit: 1, ok: (v) => (v < 5 ? multipleOf(v, 0.5) : multipleOf(v, 1)) },
  { field: 'cholesterolMg', off: 'cholesterol_serving', toUnit: 1000, ok: (v) => v === 0 || (v >= 5 && multipleOf(v, 5)) },
  { field: 'sodiumMg', off: 'sodium_serving', toUnit: 1000, ok: (v) => v === 0 || (v >= 5 && v <= 140 ? multipleOf(v, 5) : v > 140 && multipleOf(v, 10)) },
  { field: 'totalCarbohydrateG', off: 'carbohydrates_serving', toUnit: 1, ok: (v) => multipleOf(v, 1) || v === 0.5 },
  { field: 'dietaryFiberG', off: 'fiber_serving', toUnit: 1, ok: (v) => multipleOf(v, 1) || v === 0.5 },
  { field: 'totalSugarsG', off: 'sugars_serving', toUnit: 1, ok: (v) => multipleOf(v, 1) || v === 0.5 },
  { field: 'addedSugarsG', off: 'added-sugars_serving', toUnit: 1, ok: (v) => multipleOf(v, 1) || v === 0.5 },
  { field: 'proteinG', off: 'proteins_serving', toUnit: 1, ok: (v) => multipleOf(v, 1) || v === 0.5 },
];

function labelFacts(p: any): { facts: NutritionFacts; dropped: Record<string, number> } {
  const facts: NutritionFacts = {};
  const dropped: Record<string, number> = {};
  for (const rule of RULES) {
    const raw = p.nutriments?.[rule.off];
    if (typeof raw !== 'number') continue;
    const v = Math.round(raw * rule.toUnit * 100) / 100;
    if (rule.ok(v)) facts[rule.field] = v;
    else dropped[rule.field] = v;
  }
  if (p.serving_quantity && (p.serving_quantity_unit ?? 'g') === 'g' && multipleOf(Number(p.serving_quantity), 1)) {
    facts.servingSizeGrams = Number(p.serving_quantity);
  }
  return { facts, dropped };
}

mkdirSync(join(OUT, 'images'), { recursive: true });
const readJson = <T>(name: string, fallback: T): T =>
  existsSync(join(OUT, name)) ? JSON.parse(readFileSync(join(OUT, name), 'utf8')) : fallback;
const truths: RealTruth[] = readJson('truth.json', []);
/** Codes checked before and rejected, with the reason. */
const rejected: Record<string, string> = readJson('skipped.json', {});
const seen = new Set<string>([...truths.map((t) => t.code), ...Object.keys(rejected)]);
const startCount = truths.length;
let skipped = 0;
const isUsBarcode = (code: string) => Number(code.padStart(13, '0').slice(0, 3)) <= 139;

function save(): void {
  writeFileSync(join(OUT, 'truth.json'), JSON.stringify(truths, null, 2) + '\n');
  writeFileSync(join(OUT, 'skipped.json'), JSON.stringify(rejected, null, 2) + '\n');
  writeFileSync(join(OUT, 'attribution.json'), JSON.stringify({
    source: 'Open Food Facts, https://world.openfoodfacts.org',
    licenses: { data: 'ODbL 1.0', images: 'CC BY-SA 3.0' },
    downloaded: new Date().toISOString(),
    products: truths.map((t) => ({ code: t.code, url: `https://world.openfoodfacts.org/product/${t.code}`, image: t.imageUrl })),
  }, null, 2) + '\n');
}

process.stderr.write(`have ${truths.length}, ${Object.keys(rejected).length} rejected before; target ${TARGET}\n`);
for (let page = 1; truths.length < TARGET && page <= MAX_PAGES; page++) {
  const q = new URLSearchParams({
    q: 'countries:"en:united-states"',
    page_size: '50',
    page: String(page),
    sort_by: '-popularity_key',
    fields: 'code',
  });
  const hits: { code: string }[] = (await getJson(`https://search.openfoodfacts.org/search?${q}`)).hits ?? [];
  for (const { code } of hits) {
    if (truths.length >= TARGET) break;
    if (seen.has(code)) continue;
    seen.add(code);
    if (!isUsBarcode(code)) continue; // not requested, so not recorded either
    const fields = 'code,product_name,nutriments,nutrition_data_per,serving_quantity,serving_quantity_unit,selected_images,last_modified_t';
    const p = (await getJson(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=${fields}`))?.product;
    await sleep(3000); // the product API rate-limits bursts; one request every 3 s stays clear
    const display: string | undefined = p?.selected_images?.nutrition?.display?.en;
    const skip = (why: string) => {
      skipped++;
      rejected[code] = why;
      if (skipped % 10 === 0) save();
      process.stderr.write(`  skip ${code}: ${why}\n`);
    };
    if (!p) { skip('not found or not food'); continue; }
    if (!display) { skip('no English nutrition photo'); continue; }
    const { facts, dropped } = labelFacts(p);
    // Need calories and at least five label-like values to be worth scoring.
    if (facts.calories === undefined || Object.keys(facts).length < 6) {
      skip(`only ${Object.keys(facts).length} label-like values (as-sold calories: ${facts.calories ?? 'none'})`);
      continue;
    }
    const imageUrl = display.replace(/\.\d+\.jpg$/, '.full.jpg');
    const img = await fetchRetry(imageUrl);
    if (!img.ok) { skip(`image HTTP ${img.status}`); continue; }
    const image = `${code}.jpg`;
    writeFileSync(join(OUT, 'images', image), Buffer.from(await img.arrayBuffer()));
    truths.push({
      code, productName: p.product_name ?? '', image, imageUrl, facts, dropped,
      lastModified: new Date((p.last_modified_t ?? 0) * 1000).toISOString().slice(0, 10),
    });
    save();
    process.stderr.write(`${truths.length}/${TARGET} ${code} ${p.product_name ?? ''}\n`);
  }
}
save();
console.log(`kept ${truths.length - startCount} new (${truths.length} in all), skipped ${skipped}`);

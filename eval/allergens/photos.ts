/**
 * Real ingredient-list photos: how much does reading the photo (Apple Vision, as the Mac app does) lose compared
 * with the same product's typed ingredient text? Both go through the same matcher, so any difference is the
 * photo reading or the ingredient-list detection.
 *
 *   npx tsx eval/allergens/photos.ts fetch <food-allergen-scanner checkout> [per allergen=8]
 *   npx tsx eval/allergens/photos.ts run
 *
 * `fetch` picks products from that project's test split (up to N per allergen, plus N with none), and downloads
 * each one's English ingredient photo and current ingredient text from Open Food Facts into
 * eval/real/off/ingredients/ (gitignored: photos are CC-BY-SA, text ODbL; each entry keeps its source URL).
 */
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALLERGENS, checkAllergens, type AllergenKey } from '../../src/allergens/check';
import { Matcher, type Dictionary } from '../../src/allergens/matcher';
import type { Pixels } from '../../src/image/filters';
import { createOcr, defaultEngine } from '../ocr/ocr';
import { grayToPixels, resize, toGray } from '../../src/image/filters';

const UA = 'nutrition-label-checker-eval/0.1 (offline OCR benchmark)';
const OUT = join(process.cwd(), 'eval', 'real', 'off', 'ingredients');
const MAX_EDGE = 2000; // as the app sends photos
const KEYS = ALLERGENS.map((a) => a.key);

interface Entry {
  code: string;
  productName: string;
  image: string;
  imageUrl: string;
  ingredientsText: string;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** fetch with retries: Open Food Facts times out and rate-limits at times (as in eval/real/fetch-off.ts). */
async function get(url: string): Promise<Response | null> {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) });
      if (res.status !== 429 && res.status < 500) return res;
      process.stderr.write(`  HTTP ${res.status}, waiting\n`);
      await sleep(res.status === 429 ? 60_000 * (attempt + 1) : 10_000 * (attempt + 1));
    } catch (err) {
      process.stderr.write(`  connection failed (${(err as Error).message}), retrying\n`);
      await sleep(10_000 * (attempt + 1));
    }
  }
  return null;
}

async function fetchSet(repo: string, perAllergen: number) {
  mkdirSync(join(OUT, 'images'), { recursive: true });
  const rows = readFileSync(join(repo, 'allergen-data', 'test_set.jsonl'), 'utf8').trim().split('\n')
    .map((l) => JSON.parse(l) as { code: string; split: string; text_truncated: boolean; labels: Record<string, number | null> })
    .filter((r) => r.split === 'test' && !r.text_truncated);
  const want: string[] = [];
  for (const key of [...KEYS, null]) {
    const pool = rows.filter((r) => (key ? r.labels[key] === 1 : KEYS.every((k) => r.labels[k] === 0)) && !want.includes(r.code));
    // A fixed, spread-out pick so reruns choose the same products.
    want.push(...pool.filter((_, i) => i % Math.max(1, Math.floor(pool.length / (perAllergen * 3))) === 0).map((r) => r.code));
  }
  const setFile = join(OUT, 'set.json');
  const entries: Entry[] = existsSync(setFile) ? JSON.parse(readFileSync(setFile, 'utf8')) : [];
  const counts = new Map<string, number>();
  for (const code of want) {
    const row = rows.find((r) => r.code === code)!;
    const group = KEYS.find((k) => row.labels[k] === 1) ?? 'none';
    if ((counts.get(group) ?? 0) >= perAllergen) continue;
    if (entries.some((e) => e.code === code)) { counts.set(group, (counts.get(group) ?? 0) + 1); continue; }
    const res = await get(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,ingredients_text_en,selected_images`);
    await sleep(3000); // the product API rate-limits bursts
    if (!res?.ok) continue;
    const p = ((await res.json()) as { product?: any }).product;
    const display: string | undefined = p?.selected_images?.ingredients?.display?.en;
    const text: string | undefined = p?.ingredients_text_en;
    if (!display || !text) continue;
    const imageUrl = display.replace(/\.\d+\.jpg$/, '.full.jpg');
    const img = await get(imageUrl);
    if (!img?.ok) continue;
    let bytes: Buffer;
    try {
      bytes = Buffer.from(await img.arrayBuffer());
    } catch {
      continue; // the download stalled; try this product on the next run
    }
    writeFileSync(join(OUT, 'images', `${code}.jpg`), bytes);
    entries.push({ code, productName: p.product_name ?? '', image: `${code}.jpg`, imageUrl, ingredientsText: text });
    counts.set(group, (counts.get(group) ?? 0) + 1);
    writeFileSync(setFile, JSON.stringify(entries, null, 2) + '\n');
    process.stderr.write(`${entries.length} ${group} ${code} ${p.product_name ?? ''}\n`);
  }
  console.log(`${entries.length} products with an ingredient photo`);
}

async function load(path: string): Promise<Pixels> {
  const img = await loadImage(readFileSync(path));
  const scale = Math.min(1, MAX_EDGE / Math.max(img.width, img.height));
  const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
  const ctx = createCanvas(w, h).getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  return { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
}

async function run() {
  const entries: Entry[] = JSON.parse(readFileSync(join(OUT, 'set.json'), 'utf8'));
  const matcher = new Matcher(JSON.parse(readFileSync(join(process.cwd(), 'src', 'allergens', 'allergen_synonyms.json'), 'utf8')) as Dictionary);
  // OCR_ENGINE=tesseract for the browser version's reader; MIN_EDGE enlarges smaller photos first, as it may.
  const engine = defaultEngine();
  const ocr = await createOcr(engine);
  const minEdge = Number(process.env.MIN_EDGE ?? 0);
  console.log(`engine ${engine}${minEdge ? `, enlarged to ${minEdge} px` : ''}`);
  let both = 0, textOnly = 0, photoOnly = 0;
  const states = new Map<string, number>();
  const misses: string[] = [];
  const extras: string[] = [];
  const out = [];
  try {
    for (const e of entries) {
      let pixels = await load(join(OUT, 'images', e.image));
      const long = Math.max(pixels.width, pixels.height);
      if (minEdge && long < minEdge) pixels = grayToPixels(resize(toGray(pixels), Math.min(3, minEdge / long)));
      const lines = await ocr.readLines!(pixels);
      const photo = checkAllergens(lines, KEYS);
      const t = matcher.match(e.ingredientsText);
      const inText = new Set(Object.keys({ ...t.contains, ...t.may_contain }));
      const inPhoto = new Set(photo.findings.map((f) => f.key));
      states.set(photo.state, (states.get(photo.state) ?? 0) + 1);
      for (const k of KEYS as AllergenKey[]) {
        if (inText.has(k) && inPhoto.has(k)) both++;
        else if (inText.has(k)) (textOnly++, misses.push(`${e.code} ${e.productName.slice(0, 28).padEnd(28)} ${k} (photo: ${photo.state}${photo.foundHeading ? '' : ', no heading'})`));
        else if (inPhoto.has(k)) (photoOnly++, extras.push(`${e.code} ${e.productName.slice(0, 28).padEnd(28)} ${k}: ${photo.findings.find((f) => f.key === k)!.terms.join(', ')}`));
      }
      out.push({ ...e, lines, photo, text: t });
    }
  } finally {
    await ocr.terminate();
  }
  const pct = (n: number, d: number) => `${Math.round((100 * n) / Math.max(1, d))}%`;
  console.log(`${entries.length} ingredient photos`);
  console.log(`allergens in the typed text also found in the photo: ${both}/${both + textOnly} (${pct(both, both + textOnly)})`);
  console.log(`found in the photo but not the typed text: ${photoOnly}`);
  console.log(`photo results: ${[...states].map(([s, n]) => `${s} ${n}`).join(', ')}`);
  console.log(`\nmissed in the photo (in the typed text):\n${misses.map((m) => `  ${m}`).join('\n') || '  none'}`);
  console.log(`\nonly in the photo:\n${extras.map((m) => `  ${m}`).join('\n') || '  none'}`);
  writeFileSync(join(process.cwd(), 'eval', 'out', `allergen-photos-${engine}.json`), JSON.stringify(out, null, 2) + '\n');
}

if (process.argv[2] === 'fetch') await fetchSet(process.argv[3] ?? '', Number(process.argv[4] ?? 8));
else await run();

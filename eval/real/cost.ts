/**
 * How much reading work the nutrition reader does per photo: OCR passes and megapixels sent to the engine
 * (Tesseract's time grows with pixels), on the nutrition photos and on the ingredient photos.
 *
 *   OCR_ENGINE=tesseract npx tsx eval/real/cost.ts [nutrition|ingredients]
 */
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Pixels } from '../../src/image/filters';
import { readOptionsFor } from '../../src/ocr/engines';
import { readLabel } from '../../src/ocr/pipeline';
import { cachedRecognize } from '../ocr/cache';
import { createOcr } from '../ocr/ocr';

const which = process.argv[2] ?? 'ingredients';
const dir = which === 'ingredients' ? join('eval', 'real', 'off', 'ingredients') : join('eval', 'real', 'off');
const files: string[] = which === 'ingredients'
  ? (JSON.parse(readFileSync(join(dir, 'set.json'), 'utf8')) as { image: string }[]).map((e) => join(dir, 'images', e.image))
  : (JSON.parse(readFileSync(join('eval', 'out', 'real-off-tesseract.json'), 'utf8')) as { code: string }[]).map((e) => join(dir, 'images', `${e.code}.jpg`));

async function load(path: string): Promise<Pixels> {
  const img = await loadImage(readFileSync(path));
  const s = Math.min(1, 2000 / Math.max(img.width, img.height));
  const w = Math.round(img.width * s), h = Math.round(img.height * s);
  const ctx = createCanvas(w, h).getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  return { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
}

const ocr = await createOcr('tesseract');
const { recognize } = cachedRecognize('tesseract', ocr.recognizePixels);
const rows: { file: string; passes: string; reads: number; mp: number }[] = [];
for (const f of files) {
  let reads = 0, mp = 0;
  const r = await readLabel(await load(f), async (p) => (reads++, (mp += (p.width * p.height) / 1e6), recognize(p)), { ...readOptionsFor('tesseract'), ...(JSON.parse(process.env.READ_OPTIONS ?? '{}') as object) });
  rows.push({ file: f.split('/').pop()!, passes: r.passes.join(',') + (r.ingredientsOnly ? ' (ingredients only)' : ''), reads, mp });
}
await ocr.terminate();
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
console.log(`${rows.length} ${which} photos: ${(sum(rows.map((r) => r.reads)) / rows.length).toFixed(1)} reads and ${(sum(rows.map((r) => r.mp)) / rows.length).toFixed(1)} MP per photo`);
const byPasses = new Map<string, number[]>();
for (const r of rows) byPasses.set(r.passes, [...(byPasses.get(r.passes) ?? []), r.mp]);
for (const [p, mps] of [...byPasses].sort((a, b) => sum(b[1]) - sum(a[1]))) console.log(`  ${String(mps.length).padStart(3)} × ${p.padEnd(60)} ${(sum(mps) / mps.length).toFixed(1)} MP each`);

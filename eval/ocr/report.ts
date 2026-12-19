import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BLUR_SET, SAMPLES } from '../generate/samples';
import { cacheEnabled } from './cache';
import { defaultEngine } from './ocr';
import { runEndToEnd, type SampleRun } from './run';

/** Prints OCR → parser accuracy per sample and per field for the samples and the blur set; writes full runs to eval/out/. */
const TRUSTED = 0.8;
const sets = { samples: SAMPLES, blur: BLUR_SET };
const engine = defaultEngine();
console.log(`OCR engine: ${engine} (set OCR_ENGINE=vision|tesseract to change)`);
const outDir = join(process.cwd(), 'eval', 'out');
mkdirSync(outDir, { recursive: true });

for (const [name, set] of Object.entries(sets)) {
  const t0 = Date.now();
  const stats = { hits: 0, misses: 0 };
  const runs = await runEndToEnd(set, engine, { cache: cacheEnabled(), stats });
  report(name, runs, Date.now() - t0);
  console.log(`OCR cache: ${stats.hits} reused, ${stats.misses} new${cacheEnabled() ? '' : ' (off)'}`);
  writeFileSync(join(outDir, `ocr-${engine}-${name}.json`), JSON.stringify(runs, null, 2) + '\n');
}
console.log(`\nfull runs: eval/out/ocr-*.json`);

function report(name: string, runs: SampleRun[], ms: number): void {
  console.log(`\n== ${name} (${runs.length} images, ${(ms / 1000).toFixed(1)} s)`);
  console.log('sample                       correct  wrong  missing  blur  passes');
  for (const r of runs) {
    const { correct, wrong, missing, total } = r.score;
    console.log(
      `${r.id.padEnd(28)} ${`${correct}/${total}`.padStart(7)}  ${String(wrong).padStart(5)}  ${String(missing).padStart(7)}  ${r.result.blurSigma.toFixed(2).padStart(4)}  ${r.result.passes.length}`,
    );
  }
  const all = runs.flatMap((r) => r.score.fields.map((f) => ({ ...f, id: r.id })));
  const correct = all.filter((f) => f.status === 'correct');
  const wrong = all.filter((f) => f.status === 'wrong');
  const pct = ((100 * correct.length) / all.length).toFixed(0);
  console.log(`total ${correct.length}/${all.length} (${pct}%), wrong ${wrong.length}, wrong at ≥${TRUSTED}: ${wrong.filter((f) => f.confidence! >= TRUSTED).length}`);
  for (const f of wrong) console.log(`  wrong: ${f.id} ${f.field}: ${f.expected} → ${f.got} @ ${f.confidence}`);
}

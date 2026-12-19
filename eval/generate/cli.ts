import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateSample } from './generate';
import { SAMPLES } from './samples';

/** Regenerates public/samples/: one PNG and one ground-truth JSON per sample, plus an index. */

const outDir = process.argv[2] ?? join(process.cwd(), 'public', 'samples');
mkdirSync(outDir, { recursive: true });
const index = [];
for (const req of SAMPLES) {
  const { png, truth } = generateSample(req);
  writeFileSync(join(outDir, `${req.id}.png`), png);
  writeFileSync(join(outDir, `${req.id}.json`), JSON.stringify(truth, null, 2) + '\n');
  index.push({ id: req.id, image: `${req.id}.png`, truth: `${req.id}.json`, degradations: truth.degradations.map((d) => d.kind) });
  console.log(`${req.id}.png  ${truth.width}x${truth.height}  ${(png.length / 1024).toFixed(0)} KB`);
}
writeFileSync(join(outDir, 'index.json'), JSON.stringify(index, null, 2) + '\n');

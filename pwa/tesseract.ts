import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

const require = createRequire(import.meta.url);

/**
 * For the browser-only build: copies Tesseract's worker, its WebAssembly engines (LSTM builds:
 * plain, SIMD and relaxed SIMD; the browser loads the one it supports) and the English model into
 * dist/tesseract/, so the page never fetches them from a CDN.
 */
export function tesseractFiles(): Plugin {
  return {
    name: 'label-checker-tesseract-files',
    apply: 'build',
    generateBundle() {
      const core = dirname(require.resolve('tesseract.js-core/package.json'));
      const worker = join(dirname(require.resolve('tesseract.js/package.json')), 'dist', 'worker.min.js');
      const lang = join(dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int', 'eng.traineddata.gz');
      const files: [string, string][] = [
        ['tesseract/worker.min.js', worker],
        ['tesseract/eng.traineddata.gz', lang],
        ...['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js'].map(
          (f): [string, string] => [`tesseract/${f}`, join(core, f)],
        ),
      ];
      for (const [fileName, path] of files) this.emitFile({ type: 'asset', fileName, source: readFileSync(path) });
    },
  };
}

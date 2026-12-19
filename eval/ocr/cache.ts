/**
 * Disk cache for OCR results, so a parser change can be re-scored without OCR'ing every image again.
 *
 * The key is a hash of the exact pixels sent to the engine plus a fingerprint of the engine setup
 * (the Vision helper's source, or Tesseract's version and page mode), so a changed image, sharpening
 * step, tile or helper is always OCR'd fresh. Results live in eval/out/ocr-cache/ (gitignored).
 * OCR_CACHE=0 turns the cache off.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { Pixels } from '../../src/image/filters';
import type { Recognize } from '../../src/ocr/pipeline';
import type { OcrEngine } from './ocr';

const DIR = join(process.cwd(), 'eval', 'out', 'ocr-cache');

export interface CachedRecognize {
  recognize: Recognize;
  stats: { hits: number; misses: number };
}

export function cacheEnabled(): boolean {
  return process.env.OCR_CACHE !== '0';
}

/** Changes whenever the engine could return different text for the same pixels. */
function engineFingerprint(engine: OcrEngine): string {
  if (engine === 'vision') {
    const swift = readFileSync(join(process.cwd(), 'eval', 'ocr', 'vision', 'VisionOCR.swift'));
    return `vision:${createHash('sha256').update(swift).digest('hex').slice(0, 16)}`;
  }
  const require = createRequire(import.meta.url);
  const version = (require('tesseract.js/package.json') as { version: string }).version;
  return `tesseract:${version}:psm6:eng-4.0.0_best_int`;
}

export function cachedRecognize(engine: OcrEngine, recognize: Recognize): CachedRecognize {
  const stats = { hits: 0, misses: 0 };
  if (!cacheEnabled()) {
    return { recognize: async (p) => (stats.misses++, recognize(p)), stats };
  }
  const fingerprint = engineFingerprint(engine);
  const dir = join(DIR, engine);
  mkdirSync(dir, { recursive: true });
  return {
    stats,
    recognize: async (image: Pixels) => {
      const key = createHash('sha256')
        .update(`${fingerprint}|${image.width}x${image.height}|`)
        .update(Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength))
        .digest('hex');
      const file = join(dir, `${key}.txt`);
      if (existsSync(file)) {
        stats.hits++;
        return readFileSync(file, 'utf8');
      }
      stats.misses++;
      const text = await recognize(image);
      writeFileSync(file, text);
      return text;
    },
  };
}

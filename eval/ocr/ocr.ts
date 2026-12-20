import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { createWorker, OEM, PSM } from 'tesseract.js';
import type { Pixels } from '../../src/image/filters';
import type { Recognize } from '../../src/ocr/pipeline';
import type { TextLine } from '../../src/allergens/check';
import { tesseractLines } from '../../src/ocr/tesseractLines';
import { visionAvailable, VisionOcr } from './vision/vision';

export type OcrEngine = 'vision' | 'tesseract';

export interface Ocr {
  engine: OcrEngine;
  recognize(image: Buffer): Promise<{ text: string; confidence: number }>;
  /** The same engine as a `Recognize` for the read pipeline. */
  recognizePixels: Recognize;
  /** Text as lines with confidence and position, for the allergen check. */
  readLines?: (image: Pixels) => Promise<TextLine[]>;
  terminate(): Promise<void>;
}

/**
 * Apple Vision where it is available (macOS with the Xcode command line tools), else Tesseract.
 * Override with OCR_ENGINE=vision|tesseract.
 *
 * On the synthetic benchmark (docs/decisions.md) Vision with the sharpen/vote pipeline read
 * 95% of sample fields and 77% of blur-set fields, against 88% and 66% for Tesseract.
 */
export function defaultEngine(): OcrEngine {
  const env = process.env.OCR_ENGINE;
  if (env === 'vision' || env === 'tesseract') return env;
  return visionAvailable() ? 'vision' : 'tesseract';
}

export async function createOcr(engine: OcrEngine = defaultEngine()): Promise<Ocr> {
  return engine === 'vision' ? createVision() : createTesseract();
}

function createVision(): Ocr {
  if (!visionAvailable()) throw new Error('Apple Vision needs macOS with the Xcode command line tools (xcode-select --install).');
  const vision = new VisionOcr();
  return {
    engine: 'vision',
    recognize: (image) => vision.recognize(image),
    recognizePixels: async (image) => (await vision.recognize(encodePng(image))).text,
    readLines: async (image) => (await vision.recognize(encodePng(image))).lines,
    terminate: () => vision.close(),
  };
}

const require = createRequire(import.meta.url);
/** English model shipped as an npm package, so Tesseract runs offline and never fetches from a CDN. */
const LANG_PATH = join(dirname(require.resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int');

/**
 * Tesseract (LSTM), the fallback off macOS. Single-block mode reads the panel best: 66/91
 * sample fields against 54/91 for automatic layout; upscaling and binarizing made it worse.
 */
async function createTesseract(): Promise<Ocr> {
  const worker = await createWorker('eng', OEM.LSTM_ONLY, { langPath: LANG_PATH, cacheMethod: 'none', gzip: true });
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, preserve_interword_spaces: '1' });
  return {
    engine: 'tesseract',
    async recognize(image) {
      const { data } = await worker.recognize(image);
      return { text: data.text, confidence: data.confidence / 100 };
    },
    async recognizePixels(image) {
      const { data } = await worker.recognize(encodePng(image));
      return data.text;
    },
    async readLines(image) {
      // Single-block mode, as for the panel: it found more allergens than automatic (56%) or sparse (64%) layout.
      const { data } = await worker.recognize(encodePng(image), {}, { blocks: true });
      return tesseractLines(data, image.width, image.height);
    },
    terminate: async () => {
      await worker.terminate();
    },
  };
}

export function encodePng(p: Pixels): Buffer {
  const canvas = createCanvas(p.width, p.height);
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(p.width, p.height);
  image.data.set(p.data);
  ctx.putImageData(image, 0, 0);
  return canvas.toBuffer('image/png');
}

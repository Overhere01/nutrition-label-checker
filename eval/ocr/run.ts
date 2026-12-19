import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { Pixels } from '../../src/image/filters';
import { readLabel, type ReadLabelResult } from '../../src/ocr/pipeline';
import { generateSample, type GroundTruth, type SampleRequest } from '../generate/generate';
import { cachedRecognize } from './cache';
import { createOcr, type OcrEngine } from './ocr';
import { scoreSample, type SampleScore } from './score';

export interface SampleRun {
  id: string;
  truth: GroundTruth;
  result: ReadLabelResult;
  score: SampleScore;
}

export interface RunOptions {
  /** Reuse OCR results from eval/out/ocr-cache (see cache.ts). Off by default: the tests check the engine itself. */
  cache?: boolean;
  /** Filled with cache hits and misses when `cache` is on. */
  stats?: { hits: number; misses: number };
}

/** Renders each sample, reads it with the full pipeline (OCR + parse, sharpening when blurry) and scores it. */
export async function runEndToEnd(samples: SampleRequest[], engine?: OcrEngine, options: RunOptions = {}): Promise<SampleRun[]> {
  const ocr = await createOcr(engine);
  const cached = options.cache ? cachedRecognize(ocr.engine, ocr.recognizePixels) : null;
  const recognize = cached ? cached.recognize : ocr.recognizePixels;
  try {
    const runs: SampleRun[] = [];
    for (const req of samples) {
      const { png, truth } = generateSample(req);
      const result = await readLabel(await decodePng(png), recognize);
      runs.push({ id: req.id, truth, result, score: scoreSample(truth.facts, result) });
    }
    return runs;
  } finally {
    if (cached && options.stats) {
      options.stats.hits += cached.stats.hits;
      options.stats.misses += cached.stats.misses;
    }
    await ocr.terminate();
  }
}

async function decodePng(png: Buffer): Promise<Pixels> {
  const img = await loadImage(png);
  const canvas = createCanvas(img.width, img.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, img.width, img.height);
  return { width: data.width, height: data.height, data: data.data };
}

/**
 * The browser-only reader, for the GitHub Pages build (VITE_READER=browser). Runs the same
 * readLabel pipeline as the Mac server, with Tesseract compiled to WebAssembly instead of Apple
 * Vision. Photos never leave the device: everything here runs in the page.
 *
 * Tesseract's files (worker, engine, English model) are copied into the build under tesseract/
 * (pwa/tesseract.ts), so the page fetches nothing from other sites. They're downloaded on the first
 * read (about 7 MB) and cached for offline use.
 *
 * On the real-photo set this engine read far fewer values than Vision (docs/decisions.md), so the
 * page asks people to check every value.
 */
import type { Pixels } from '../image/filters';
import { readLabel, type Recognize } from '../ocr/pipeline';
import type { ReadResponse } from './api';

/** Same long edge as the server and the evals. */
const MAX_EDGE = 2000;

type TesseractWorker = Awaited<ReturnType<typeof import('tesseract.js')['createWorker']>>;
let workerPromise: Promise<TesseractWorker> | null = null;

/** Starts Tesseract once, with the settings measured in eval/ocr/ocr.ts (LSTM, single block). */
function tesseract(): Promise<TesseractWorker> {
  workerPromise ??= (async () => {
    const { createWorker, OEM, PSM } = await import('tesseract.js');
    const base = new URL(`${import.meta.env.BASE_URL}tesseract/`, location.href).href;
    const worker = await createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: `${base}worker.min.js`,
      corePath: base,
      langPath: base,
      gzip: true,
      workerBlobURL: false,
    });
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, preserve_interword_spaces: '1' });
    return worker;
  })().catch((err: unknown) => {
    workerPromise = null; // let the next photo try again
    throw new Error(`The in-browser reader couldn't start (${(err as Error).message}). Check your connection for the first use.`);
  });
  return workerPromise;
}

const recognize: Recognize = async (image) => {
  const worker = await tesseract();
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
  const { data } = await worker.recognize(canvas);
  return data.text;
};

export async function readPhotoInBrowser(file: Blob): Promise<ReadResponse> {
  const pixels = await decode(file);
  await tesseract(); // download and start the reader before the clock starts
  const t0 = performance.now();
  const result = await readLabel(pixels, recognize);
  return { ...result, engine: 'tesseract-browser', ms: Math.round(performance.now() - t0), width: pixels.width, height: pixels.height };
}

async function decode(file: Blob): Promise<Pixels> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('This browser cannot open that file as an image. Try a JPEG or PNG.');
  }
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  return { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data };
}

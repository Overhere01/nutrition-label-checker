/**
 * The browser-only reader, for the GitHub Pages build (VITE_READER=browser). Runs the same
 * readLabel pipeline as the Mac server, with Tesseract compiled to WebAssembly instead of Apple
 * Vision. Photos never leave the device: everything here runs in the page.
 *
 * The image clean-up and parsing run in a worker (readerWorker.ts) so the page stays responsive;
 * the worker hands each OCR pass back here for Tesseract, which runs in a worker of its own.
 *
 * Tesseract's files (worker, engine, English model) are copied into the build under tesseract/
 * (pwa/tesseract.ts), so the page fetches nothing from other sites. They're downloaded on the first
 * read (about 7 MB) and cached for offline use.
 *
 * On the real-photo set this engine read far fewer values than Vision (docs/decisions.md), so the
 * page asks people to check every value. For the allergen check it reads the photo once more as lines,
 * and each half on its own (PARTS), since it garbles photos with columns or several panels; see
 * docs/decisions.md for how many allergens that finds.
 */
import type { PartReading, TextLine } from '../allergens/check';
import { cropPixels, type Pixels } from '../image/filters';
import { tesseractLines } from '../ocr/tesseractLines';
import type { ReadLabelResult } from '../ocr/pipeline';
import type { ReadResponse } from './api';
import type { FromWorker, ToWorker } from './readerWorker';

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

async function recognize(image: Pixels): Promise<string> {
  const worker = await tesseract();
  const { data } = await worker.recognize(toCanvas(image));
  return data.text;
}

/** The photo's text as lines with confidence and position, for the allergen check. */
async function readLines(image: Pixels): Promise<TextLine[]> {
  const worker = await tesseract();
  const { data } = await worker.recognize(toCanvas(image), {}, { blocks: true });
  return tesseractLines(data, image.width, image.height);
}

/** Parts of the photo read on their own for the allergen check, overlapping so no line is cut in two everywhere. */
const PARTS: { label: string; box: [number, number, number, number] }[] = [
  { label: 'Left half', box: [0, 0, 0.55, 1] },
  { label: 'Right half', box: [0.45, 0, 1, 1] },
];

async function readParts(image: Pixels): Promise<PartReading[]> {
  const parts: PartReading[] = [];
  for (const { label, box } of PARTS) parts.push({ label, lines: await readLines(cropPixels(image, ...box)) });
  return parts;
}

function toCanvas(image: Pixels): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  // The pixels are a copy nothing else uses, so they can be used directly.
  canvas.getContext('2d')!.putImageData(new ImageData(image.data as Uint8ClampedArray<ArrayBuffer>, image.width, image.height), 0, 0);
  return canvas;
}

let pipeline: Worker | null = null;
const pendingReads = new Map<number, { resolve: (r: ReadLabelResult) => void; reject: (e: Error) => void }>();
let nextReadId = 1;

/** The pipeline worker, started on first use; it asks this page to OCR each pass. */
function pipelineWorker(): Worker {
  if (pipeline) return pipeline;
  const worker = new Worker(new URL('./readerWorker.ts', import.meta.url), { type: 'module', name: 'label-reader' });
  const send = (message: ToWorker) => worker.postMessage(message);
  worker.onmessage = (event: MessageEvent<FromWorker>) => {
    const msg = event.data;
    if (msg.type === 'ocr') {
      recognize(msg.image).then(
        (text) => send({ type: 'ocr-result', id: msg.id, text }),
        (err: unknown) => send({ type: 'ocr-error', id: msg.id, message: (err as Error).message }),
      );
      return;
    }
    const waiting = pendingReads.get(msg.id);
    pendingReads.delete(msg.id);
    if (msg.type === 'done') waiting?.resolve(msg.result);
    else waiting?.reject(new Error(msg.message));
  };
  worker.onerror = (event) => {
    event.preventDefault();
    const error = new Error(`The photo reader stopped unexpectedly${event.message ? ` (${event.message})` : ''}. Try again.`);
    for (const waiting of pendingReads.values()) waiting.reject(error);
    pendingReads.clear();
    worker.terminate();
    pipeline = null; // a fresh worker next time
  };
  pipeline = worker;
  return worker;
}

function readInWorker(pixels: Pixels): Promise<ReadLabelResult> {
  const id = nextReadId++;
  const worker = pipelineWorker();
  return new Promise((resolve, reject) => {
    pendingReads.set(id, { resolve, reject });
    const message: ToWorker = { type: 'read', id, pixels };
    worker.postMessage(message, [pixels.data.buffer]); // handed over, not copied
  });
}

/** Reads the label; with `lines`, also reads the photo's text as lines for the allergen check. */
export async function readPhotoInBrowser(file: Blob, { lines = false } = {}): Promise<ReadResponse> {
  const pixels = await decode(file);
  const { width, height } = pixels;
  // The pipeline worker takes the pixels over, so the line read needs its own copy.
  const forLines: Pixels | null = lines ? { width, height, data: new Uint8ClampedArray(pixels.data) } : null;
  await tesseract(); // download and start the reader before the clock starts
  const t0 = performance.now();
  const result = await readInWorker(pixels);
  const read = forLines ? { lines: await readLines(forLines), parts: await readParts(forLines) } : {};
  return { ...result, ...read, engine: 'tesseract-browser', ms: Math.round(performance.now() - t0), width, height };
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

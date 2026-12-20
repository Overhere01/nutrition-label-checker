/**
 * Runs the read pipeline (blur estimate, sharpening, deconvolution, tiling, parsing, voting) off the
 * page, so a blurry photo doesn't freeze it. Browser-only build.
 *
 * OCR itself is handed back to the page, which passes it to Tesseract's own worker. That avoids
 * starting a worker from a worker, which not every browser allows.
 *
 * Messages in:  { type: 'read', id, pixels } | { type: 'ocr-result', id, text } | { type: 'ocr-error', id, message }
 * Messages out: { type: 'ocr', id, image } | { type: 'done', id, result } | { type: 'error', id, message }
 */
import type { Pixels } from '../image/filters';
import { readOptionsFor } from '../ocr/engines';
import { readLabel, type ReadLabelResult } from '../ocr/pipeline';

export type ToWorker =
  | { type: 'read'; id: number; pixels: Pixels }
  | { type: 'ocr-result'; id: number; text: string }
  | { type: 'ocr-error'; id: number; message: string };

export type FromWorker =
  | { type: 'ocr'; id: number; image: Pixels }
  | { type: 'done'; id: number; result: ReadLabelResult }
  | { type: 'error'; id: number; message: string };

const post = (message: FromWorker, transfer: Transferable[] = []) => self.postMessage(message, { transfer });

const pendingOcr = new Map<number, { resolve: (text: string) => void; reject: (e: Error) => void }>();
let nextOcrId = 1;

function recognize(image: Pixels): Promise<string> {
  const id = nextOcrId++;
  return new Promise((resolve, reject) => {
    pendingOcr.set(id, { resolve, reject });
    // A copy goes to the page; the pipeline may still use the original.
    const copy: Pixels = { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) };
    post({ type: 'ocr', id, image: copy }, [copy.data.buffer]);
  });
}

self.onmessage = async (event: MessageEvent<ToWorker>) => {
  const msg = event.data;
  if (msg.type === 'ocr-result' || msg.type === 'ocr-error') {
    const waiting = pendingOcr.get(msg.id);
    pendingOcr.delete(msg.id);
    if (msg.type === 'ocr-result') waiting?.resolve(msg.text);
    else waiting?.reject(new Error(msg.message));
    return;
  }
  try {
    post({ type: 'done', id: msg.id, result: await readLabel(msg.pixels, recognize, readOptionsFor('tesseract')) });
  } catch (err) {
    post({ type: 'error', id: msg.id, message: (err as Error).message });
  }
};

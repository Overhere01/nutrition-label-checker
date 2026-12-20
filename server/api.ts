/**
 * The app's local API: POST /api/read with a photo in the body returns the fields read from it.
 * Runs the same pipeline the evals measure (src/ocr/pipeline.ts), so the app reads as well as
 * docs/decisions.md says.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { Pixels } from '../src/image/filters';
import { readOptionsFor } from '../src/ocr/engines';
import { readLabel, type ReadLabelResult, type Recognize } from '../src/ocr/pipeline';
import type { TextLine } from '../src/allergens/check';
import type { Pairing } from './pairing';

/** Photos are scaled to this long edge, as in the real-photo eval. */
export const MAX_EDGE = 2000;
/** Larger uploads are refused. The app scales photos down before sending, so this is generous. */
export const MAX_BYTES = 25 * 1024 * 1024;

export interface ReadResponse extends ReadLabelResult {
  /** Every line of text in the photo, for the allergen check in the app. Only when the engine gives lines (Vision). */
  lines?: TextLine[];
  engine: string;
  ms: number;
  width: number;
  height: number;
}

export interface ApiOptions {
  engine: string;
  recognize: Recognize;
  /** Reads the photo's text as lines for the allergen check; without it, responses carry no lines. */
  readLines?: (image: Pixels) => Promise<TextLine[]>;
  /** Who may read photos. Without it everyone may: only for a server on loopback. */
  pairing?: Pairing;
}

export function createApi({ engine, recognize, readLines, pairing }: ApiOptions) {
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const allowed = pairing ? pairing.allowed(req) : true;
    if (url.pathname === '/api/health' && req.method === 'GET') {
      send(res, 200, allowed ? { ok: true, engine, paired: true } : { ok: true, paired: false });
      return true;
    }
    if (url.pathname === '/api/pair') {
      if (req.method !== 'POST' || !pairing) {
        send(res, 405, { error: 'Pairing is not available here.' });
        return true;
      }
      try {
        const body = JSON.parse((await readBody(req, 1024)).toString('utf8')) as { code?: unknown };
        const key = typeof body.code === 'string' ? pairing.pair(body.code) : null;
        if (key) send(res, 200, { key });
        else send(res, 403, { error: 'That code isn\u2019t right. Check the code shown in the terminal on your Mac.' });
      } catch {
        send(res, 400, { error: 'Send {"code": "123456"}.' });
      }
      return true;
    }
    if (url.pathname === '/api/read') {
      if (req.method !== 'POST') {
        send(res, 405, { error: 'Use POST with the photo as the request body.' });
        return true;
      }
      if (!allowed) {
        send(res, 401, { error: 'This device isn\u2019t paired with the Mac yet.' });
        return true;
      }
      try {
        const body = await readBody(req);
        if (body.length === 0) {
          send(res, 400, { error: 'No photo in the request.' });
          return true;
        }
        send(res, 200, await readPhoto(body, engine, recognize, readLines));
      } catch (err) {
        const e = err as Error & { status?: number };
        send(res, e.status ?? 400, { error: e.message });
      }
      return true;
    }
    return false; // not an API route
  };
}

export async function readPhoto(
  photo: Buffer,
  engine: string,
  recognize: Recognize,
  readLines?: (image: Pixels) => Promise<TextLine[]>,
): Promise<ReadResponse> {
  let pixels: Pixels;
  try {
    pixels = await decode(photo);
  } catch {
    throw Object.assign(new Error('That file could not be read as an image (JPEG, PNG or WebP).'), { status: 415 });
  }
  const t0 = Date.now();
  // Tesseract (a server off macOS) gets the same help as the browser reader; Vision needs none.
  const result = await readLabel(pixels, recognize, engine === 'tesseract' ? readOptionsFor('tesseract') : {});
  // One more plain read of the whole photo for the ingredient list: the nutrition passes may be
  // sharpened or zoomed copies, and the allergen check needs every line with its confidence.
  const lines = readLines ? await readLines(pixels) : undefined;
  return { ...result, ...(lines ? { lines } : {}), engine, ms: Date.now() - t0, width: pixels.width, height: pixels.height };
}

async function decode(photo: Buffer): Promise<Pixels> {
  const img = await loadImage(photo);
  const scale = Math.min(1, MAX_EDGE / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h);
  return { width: w, height: h, data: d.data };
}

function readBody(req: IncomingMessage, limit = MAX_BYTES): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (chunk: Buffer) => {
      if (tooBig) return; // discard the rest, so the refusal can still be sent
      size += chunk.length;
      if (size > limit) {
        tooBig = true;
        chunks.length = 0;
        const mb = limit >= 1024 * 1024 ? `${Math.round(limit / 1024 / 1024)} MB` : `${limit} bytes`;
        reject(Object.assign(new Error(`Request is over ${mb}.`), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!tooBig) resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

function send(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(status >= 400 ? { Connection: 'close' } : {}),
  });
  res.end(JSON.stringify(body));
}

import type { ParsedFields } from '../parse';
import type { NutritionFacts, SanityIssue } from '../rules';
import type { PartReading, TextLine } from '../allergens/check';

/** What POST /api/read returns (server/api.ts). */
export interface ReadResponse {
  fields: ParsedFields;
  facts: NutritionFacts;
  missing: string[];
  issues: SanityIssue[];
  blurSigma: number;
  passes: string[];
  /** The photo looked like an ingredient list, so it wasn't searched further for a nutrition panel. */
  ingredientsOnly?: boolean;
  /** Every line of text in the photo, for the allergen check (Mac server with Apple Vision only). */
  lines?: TextLine[];
  /** Readings of parts of the photo, merged into the allergen check (browser version only). */
  parts?: PartReading[];
  engine: string;
  ms: number;
  width: number;
  height: number;
}

/** Matches the server's limit, so the photo isn't scaled twice. */
const MAX_EDGE = 2000;

const KEY_STORAGE = 'label-checker:device-key';
const KEY_HEADER = 'x-label-checker-key';

/** The key this device got when it was paired with the Mac (phones only; the Mac itself needs none). */
function deviceKey(): string | null {
  try {
    return localStorage.getItem(KEY_STORAGE);
  } catch {
    return null;
  }
}

function authHeaders(): Record<string, string> {
  const key = deviceKey();
  return key ? { [KEY_HEADER]: key } : {};
}

export type Health = { ok: true; paired: true; engine: string } | { ok: true; paired: false };

export async function health(): Promise<Health> {
  const r = await fetch('/api/health', { headers: authHeaders(), cache: 'no-store' });
  if (!r.ok) throw new Error('The local server is not answering.');
  return r.json();
}

/** Trades the code shown on the Mac for a device key, and keeps it. */
export async function pair(code: string): Promise<void> {
  const r = await fetch('/api/pair', { method: 'POST', body: JSON.stringify({ code }), headers: { 'Content-Type': 'application/json' } });
  const json = (await r.json().catch(() => ({}))) as { key?: string; error?: string };
  if (!r.ok || !json.key) throw new Error(json.error ?? `The Mac answered ${r.status}.`);
  try {
    localStorage.setItem(KEY_STORAGE, json.key);
  } catch {
    throw new Error('This browser won\u2019t store the pairing (private browsing?), so it can\u2019t stay paired.');
  }
}

/**
 * Scales the photo in the browser (which also applies the camera's rotation and opens formats
 * like HEIC where the browser can), then sends it to the local server to read.
 */
export async function readPhoto(file: Blob): Promise<ReadResponse> {
  const body = await shrink(file);
  const r = await fetch('/api/read', { method: 'POST', body, headers: { 'Content-Type': body.type, ...authHeaders() } });
  const json = await r.json().catch(() => ({ error: `The server answered ${r.status}.` }));
  if (!r.ok) throw new Error((json as { error?: string }).error ?? `The server answered ${r.status}.`);
  return json as ReadResponse;
}

async function shrink(file: Blob): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('This browser cannot open that file as an image. Try a JPEG or PNG.');
  }
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && (file.type === 'image/jpeg' || file.type === 'image/png')) {
    bitmap.close();
    return file;
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not prepare the photo.'))), 'image/jpeg', 0.95),
  );
}

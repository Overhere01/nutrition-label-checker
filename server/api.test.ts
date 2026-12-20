import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCanvas } from '@napi-rs/canvas';
import { createApi, type ReadResponse } from './api';

/** A fake OCR engine: every image "says" the same label. */
const LABEL = 'Nutrition Facts\nServing size 1 slice (38g)\nCalories 100\nTotal Fat 1.5g 2%\nSodium 200mg 9%\nTotal Carbohydrate 19g 7%\nDietary Fiber 1g 4%\nTotal Sugars 2g\nIncludes 2g Added Sugars 4%\nProtein 4g';

let server: Server;
let base = '';
const seen: { width: number; height: number }[] = [];

beforeAll(async () => {
  const api = createApi({
    engine: 'fake',
    recognize: async (image) => {
      seen.push({ width: image.width, height: image.height });
      return LABEL;
    },
  });
  server = createServer(async (req, res) => {
    if (!(await api(req, res))) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

function png(width: number, height: number): Buffer {
  const c = createCanvas(width, height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#000';
  for (let x = 10; x < width - 10; x += 12) ctx.fillRect(x, 10, 5, height - 20);
  return c.toBuffer('image/png');
}

describe('local API', () => {
  it('reports health and the engine', async () => {
    const r = await fetch(`${base}/api/health`);
    expect(await r.json()).toEqual({ ok: true, engine: 'fake', paired: true });
  });

  it('reads a photo and returns fields with confidence', async () => {
    const r = await fetch(`${base}/api/read`, { method: 'POST', body: png(400, 600), headers: { 'Content-Type': 'image/png' } });
    expect(r.status).toBe(200);
    const body = (await r.json()) as ReadResponse;
    expect(body.facts).toMatchObject({ calories: 100, sodiumMg: 200, addedSugarsG: 2, servingSizeGrams: 38 });
    expect(body.fields.calories!.confidence).toBeGreaterThan(0.9);
    expect(body.engine).toBe('fake');
    expect(body.passes[0]).toBe('original');
    expect(body.lines).toBeUndefined(); // no line reader, no lines
  });

  it('adds the text lines for the allergen check when the engine gives them', async () => {
    const line = { text: 'Ingredients: wheat flour', confidence: 0.9, minX: 0.1, minY: 0.1, maxX: 0.9, maxY: 0.2 };
    const api = createApi({ engine: 'fake', recognize: async () => LABEL, readLines: async () => [line] });
    const s = createServer(async (req, res) => void (await api(req, res)));
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    try {
      const r = await fetch(`http://127.0.0.1:${(s.address() as AddressInfo).port}/api/read`, { method: 'POST', body: png(200, 200) });
      expect(((await r.json()) as ReadResponse).lines).toEqual([line]);
    } finally {
      await new Promise<void>((r) => s.close(() => r()));
    }
  });

  it('scales big photos to a 2000 px long edge', async () => {
    seen.length = 0;
    await fetch(`${base}/api/read`, { method: 'POST', body: png(3000, 1500) });
    expect(seen[0]).toEqual({ width: 2000, height: 1000 });
  });

  it('refuses what is not an image, and GET', async () => {
    const bad = await fetch(`${base}/api/read`, { method: 'POST', body: 'hello' });
    expect(bad.status).toBe(415);
    expect(((await bad.json()) as { error: string }).error).toMatch(/image/);
    expect((await fetch(`${base}/api/read`)).status).toBe(405);
    expect((await fetch(`${base}/api/read`, { method: 'POST' })).status).toBe(400);
  });

  it('leaves other routes to the page server', async () => {
    expect((await fetch(`${base}/index.html`)).status).toBe(404);
  });

  it('has no pairing endpoint when the server is loopback-only', async () => {
    expect((await fetch(`${base}/api/pair`, { method: 'POST', body: '{"code":"000000"}' })).status).toBe(405);
  });
});

describe('local API with pairing', () => {
  let paired: Server;
  let url = '';
  beforeAll(async () => {
    // Stands in for a phone on Wi-Fi: requests count as remote unless they carry the key.
    const api = createApi({
      engine: 'fake',
      recognize: async () => LABEL,
      pairing: {
        code: '123456',
        allowed: (req) => req.headers['x-label-checker-key'] === 'device-key',
        pair: (code) => (code === '123456' ? 'device-key' : null),
      },
    });
    paired = createServer(async (req, res) => void (await api(req, res)));
    await new Promise<void>((r) => paired.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(paired.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => paired.close(() => r())));

  it('tells an unpaired device to pair, without naming the engine', async () => {
    expect(await (await fetch(`${url}/api/health`)).json()).toEqual({ ok: true, paired: false });
  });

  it('refuses photos from an unpaired device', async () => {
    const r = await fetch(`${url}/api/read`, { method: 'POST', body: png(100, 100) });
    expect(r.status).toBe(401);
  });

  it('gives the key for the right code only', async () => {
    const wrong = await fetch(`${url}/api/pair`, { method: 'POST', body: JSON.stringify({ code: '000000' }) });
    expect(wrong.status).toBe(403);
    const right = await fetch(`${url}/api/pair`, { method: 'POST', body: JSON.stringify({ code: '123456' }) });
    expect(await right.json()).toEqual({ key: 'device-key' });
    expect((await fetch(`${url}/api/pair`, { method: 'POST', body: 'x'.repeat(5000) })).status).toBe(400);
  });

  it('reads photos once paired', async () => {
    const headers = { 'x-label-checker-key': 'device-key' };
    expect(await (await fetch(`${url}/api/health`, { headers })).json()).toMatchObject({ paired: true, engine: 'fake' });
    expect((await fetch(`${url}/api/read`, { method: 'POST', body: png(100, 100), headers })).status).toBe(200);
  });
});

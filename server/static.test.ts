import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStatic } from './static';

let server: Server;
let port = 0;
const root = mkdtempSync(join(tmpdir(), 'label-static-'));

beforeAll(async () => {
  mkdirSync(join(root, 'dist', 'assets'), { recursive: true });
  writeFileSync(join(root, 'dist', 'index.html'), '<!doctype html><p>app</p>');
  writeFileSync(join(root, 'dist', 'assets', 'index-abc.js'), 'console.log(1)');
  writeFileSync(join(root, 'dist', 'manifest.webmanifest'), '{}');
  writeFileSync(join(root, 'secret.txt'), 'outside dist');
  const serve = createStatic(join(root, 'dist'));
  server = createServer((req, res) => void serve(req, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

/** A raw request, so paths like /../ reach the server unnormalized (fetch would clean them up). */
function get(path: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET' }, (res) => {
      let body = '';
      res.on('data', (c: Buffer) => (body += c.toString()));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('static files', () => {
  it('serves the page, revalidated on each visit', async () => {
    const r = await get('/');
    expect(r.status).toBe(200);
    expect(r.body).toContain('app');
    expect(r.headers['content-type']).toMatch(/text\/html/);
    expect(r.headers['cache-control']).toBe('no-cache');
  });

  it('caches hashed assets for a year and types the manifest', async () => {
    expect((await get('/assets/index-abc.js')).headers['cache-control']).toMatch(/immutable/);
    expect((await get('/manifest.webmanifest')).headers['content-type']).toMatch(/manifest\+json/);
  });

  it('sends the app for page routes but 404s missing files', async () => {
    expect((await get('/some/page')).body).toContain('app');
    expect((await get('/missing.js')).status).toBe(404);
  });

  it('never serves files outside dist', async () => {
    for (const path of ['/../secret.txt', '/%2e%2e/secret.txt', '/assets/..%2f..%2fsecret.txt']) {
      const r = await get(path);
      expect(r.body).not.toContain('outside dist');
    }
  });
});

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSetup } from './setup';

const dir = mkdtempSync(join(tmpdir(), 'label-setup-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', join(dir, 'k'), '-out', join(dir, 'c'), '-days', '1', '-subj', '/CN=test CA'], { stdio: 'ignore' });
const caCert = readFileSync(join(dir, 'c'));

let server: Server;
let base = '';
beforeAll(async () => {
  server = createServer(createSetup({ appUrls: ['https://mac.local:5174/'], caCert, caFingerprint: 'AA:BB' }));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('phone setup page', () => {
  it('offers iPhones a configuration profile, inline so Safari offers to install it', async () => {
    const r = await fetch(`${base}/label-checker.mobileconfig`);
    expect(r.headers.get('content-type')).toBe('application/x-apple-aspen-config');
    expect(r.headers.get('content-disposition')).toBeNull();
    const body = await r.text();
    expect(body).toContain('<string>com.apple.security.root</string>');
    const der = Buffer.from(body.match(/<data>([\s\S]*?)<\/data>/)![1]!.replace(/\s/g, ''), 'base64');
    const pemBody = caCert.toString().replace(/-----[^-]+-----|\s/g, '');
    expect(der.toString('base64')).toBe(pemBody);
    expect(body).toBe(await (await fetch(`${base}/label-checker.mobileconfig`)).text()); // same profile every time
  });

  it('offers the plain certificate for Android, and the page links both', async () => {
    const crt = await fetch(`${base}/label-checker-ca.crt`);
    expect(crt.headers.get('content-type')).toBe('application/x-x509-ca-cert');
    const page = await (await fetch(`${base}/`)).text();
    expect(page).toContain('href="/label-checker.mobileconfig"');
    expect(page).toContain('href="/label-checker-ca.crt"');
    expect(page).toContain('https://mac.local:5174/');
  });

  it('serves nothing else', async () => {
    expect((await fetch(`${base}/api/read`, { method: 'POST' })).status).toBe(405);
    expect((await fetch(`${base}/anything`, { redirect: 'manual' })).status).toBe(302);
  });
});

import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPairing, isLoopback, KEY_HEADER } from './pairing';

function req(address: string, key?: string): IncomingMessage {
  return { socket: { remoteAddress: address }, headers: key ? { [KEY_HEADER]: key } : {} } as unknown as IncomingMessage;
}

describe('pairing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'label-pair-'));

  it('always allows this Mac and refuses other devices without the key', () => {
    const p = createPairing(join(dir, 'k1'));
    expect(isLoopback(req('::ffff:127.0.0.1'))).toBe(true);
    expect(p.allowed(req('127.0.0.1'))).toBe(true);
    expect(p.allowed(req('192.168.1.50'))).toBe(false);
    expect(p.allowed(req('192.168.1.50', 'guess'))).toBe(false);
  });

  it('gives the device key for the right code, then changes the code', () => {
    const codes: string[] = [];
    const p = createPairing(join(dir, 'k2'), (c) => codes.push(c));
    const code = p.code;
    expect(code).toMatch(/^\d{6}$/);
    const key = p.pair(` ${code} `);
    expect(key).toBeTruthy();
    expect(p.allowed(req('192.168.1.50', key!))).toBe(true);
    expect(codes).toHaveLength(1);
    expect(p.pair(code)).toBeNull(); // the old code no longer works... unless the new one happens to match
  });

  it('changes the code after 5 wrong tries', () => {
    const codes: string[] = [];
    const p = createPairing(join(dir, 'k3'), (c) => codes.push(c));
    const first = p.code;
    const wrong = first === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) p.pair(wrong);
    expect(p.code).toBe(first);
    p.pair(wrong);
    expect(codes).toHaveLength(1);
  });

  it('keeps the device key across restarts, readable only by you', () => {
    const file = join(dir, 'k4');
    const a = createPairing(file);
    const key = a.pair(a.code)!;
    const b = createPairing(file);
    expect(b.allowed(req('10.0.0.5', key))).toBe(true);
    expect(readFileSync(file, 'utf8').trim()).toBe(key);
    expect(statSync(file).mode & 0o077).toBe(0);
  });
});

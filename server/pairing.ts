/**
 * Who may use the photo reader over Wi-Fi. This Mac (loopback) always may. Another device must
 * first enter the 6-digit code printed in the Mac's terminal; it then gets a device key, which
 * it sends with every request. The key is saved so a paired phone stays paired across restarts.
 *
 * The code changes on every start and after 5 wrong tries, so guessing it (1 in a million per
 * code) isn't practical. To unpair every device, delete .certs/device-key.
 */
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';

export const KEY_HEADER = 'x-label-checker-key';
const MAX_TRIES = 5;

export interface Pairing {
  /** The code to show on the Mac. */
  readonly code: string;
  /** True for this Mac, or a request carrying the device key. */
  allowed(req: IncomingMessage): boolean;
  /** The device key for a correct code, else null. A wrong code counts against the tries left. */
  pair(code: string): string | null;
}

export function isLoopback(req: IncomingMessage): boolean {
  const a = req.socket.remoteAddress ?? '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

export function createPairing(keyFile: string, onNewCode: (code: string) => void = () => {}): Pairing {
  let deviceKey: string;
  if (existsSync(keyFile)) {
    deviceKey = readFileSync(keyFile, 'utf8').trim();
  } else {
    deviceKey = randomBytes(32).toString('base64url');
    writeFileSync(keyFile, deviceKey + '\n', { mode: 0o600 });
    chmodSync(keyFile, 0o600);
  }
  const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
  let code = newCode();
  let triesLeft = MAX_TRIES;

  return {
    get code() {
      return code;
    },
    allowed(req) {
      if (isLoopback(req)) return true;
      const sent = req.headers[KEY_HEADER];
      return typeof sent === 'string' && same(sent, deviceKey);
    },
    pair(attempt) {
      if (same(attempt.trim(), code)) {
        code = newCode(); // one code, one device
        triesLeft = MAX_TRIES;
        onNewCode(code);
        return deviceKey;
      }
      triesLeft -= 1;
      if (triesLeft <= 0) {
        code = newCode();
        triesLeft = MAX_TRIES;
        onNewCode(code);
      }
      return null;
    },
  };
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

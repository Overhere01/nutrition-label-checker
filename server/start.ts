/**
 * `npm run app`: builds the app, then serves it and the local API from one process, on this
 * computer only. `npm run app:dev` serves the source through Vite instead (live reload, no
 * service worker, so no offline mode or install).
 *
 *   npm run app             # http://localhost:5173
 *   npm run app:phone       # also on your Wi-Fi, for a phone (HTTPS + pairing code)
 *   PORT=8080 npm run app
 *
 * OCR is Apple Vision where available (macOS with the Xcode command line tools), else Tesseract;
 * OCR_ENGINE=vision|tesseract overrides. Photos are read in memory and never written to disk.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { hostname, networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createOcr, defaultEngine } from '../eval/ocr/ocr';
import { createApi } from './api';
import { ensureCerts } from './certs';
import { createPairing } from './pairing';
import { createSetup } from './setup';
import { createStatic } from './static';

const PORT = Number(process.env.PORT ?? 5173);
/** This Mac only. The Wi-Fi servers (PHONE=1) require HTTPS and a paired device for photos. */
const HOST = '127.0.0.1';
const DEV = process.env.APP_DEV === '1';
const PHONE = process.env.PHONE === '1';
const HTTPS_PORT = PORT + 1;
const SETUP_PORT = PORT + 2;
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const DIST = ROOT + 'dist/';
const CERTS = ROOT + '.certs/';

if (!DEV && !existsSync(DIST + 'index.html')) {
  console.error('No build found in dist/. Run `npm run app` (it builds first) or `npm run app:dev`.');
  process.exit(1);
}
if (PHONE && DEV) {
  console.error('Phone access needs the built app (the service worker): use `npm run app:phone`.');
  process.exit(1);
}

const engine = defaultEngine();
const ocr = await createOcr(engine);
if (PHONE) mkdirSync(CERTS, { recursive: true, mode: 0o700 });
const pairing = PHONE
  ? createPairing(CERTS + 'device-key', (code) => console.log(`New pairing code: ${code}`))
  : undefined;
const api = createApi({
  engine,
  recognize: ocr.recognizePixels,
  ...(ocr.readLines ? { readLines: ocr.readLines } : {}),
  ...(pairing ? { pairing } : {}),
});

let page: (req: IncomingMessage, res: ServerResponse) => void;
let closePage = async () => {};
if (DEV) {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
  page = (req, res) => vite.middlewares(req, res);
  closePage = () => vite.close();
} else {
  const serve = createStatic(DIST);
  page = (req, res) => void serve(req, res);
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    if (await api(req, res)) return;
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: (err as Error).message }));
    return;
  }
  page(req, res);
}

const servers = [createHttpServer(handle)];
const ocrName = engine === 'vision' ? 'Apple Vision' : 'Tesseract';
servers[0]!.listen(PORT, HOST, () => {
  console.log(`Nutrition Label Checker: http://localhost:${PORT}  (OCR: ${ocrName}${DEV ? ', dev mode' : ''})`);
});

if (PHONE && pairing) {
  const name = localName();
  const ips = privateAddresses();
  if (ips.length === 0) {
    console.error('No Wi-Fi or Ethernet address found, so a phone can\u2019t reach this Mac. Connect to your network and restart.');
  }
  const certs = ensureCerts(CERTS, [name, 'localhost'], [...ips, '127.0.0.1']);
  const appUrls = [`https://${name}:${HTTPS_PORT}/`, ...ips.map((ip) => `https://${ip}:${HTTPS_PORT}/`)];
  const https = createHttpsServer({ key: certs.key, cert: certs.cert }, (req, res) => void handle(req, res));
  const setup = createHttpServer(createSetup({ appUrls, caCert: certs.caCert, caFingerprint: certs.caFingerprint }));
  servers.push(https as unknown as ReturnType<typeof createHttpServer>, setup);
  https.listen(HTTPS_PORT, '::'); // IPv6 and IPv4: phones often reach .local names over IPv6
  setup.listen(SETUP_PORT, '::', () => {
    console.log('');
    console.log('Phone access is on, for devices on this Wi-Fi.');
    console.log(`  1. On your phone, open:  http://${name}:${SETUP_PORT}/`);
    if (ips[0]) console.log(`     (or http://${ips[0]}:${SETUP_PORT}/)`);
    console.log('     and follow the steps there (install and trust the certificate, once).');
    console.log(`  2. When the app asks, enter this pairing code:  ${pairing.code}`);
    console.log(`  Certificate fingerprint: ${certs.caFingerprint}`);
    console.log('  If macOS asks whether node may accept incoming connections, choose Allow.');
    console.log('');
  });
}

/** This Mac's Bonjour name (e.g. My-Mac.local), which phones on the Wi-Fi can resolve. */
function localName(): string {
  try {
    return execFileSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' }).trim() + '.local';
  } catch {
    const h = hostname();
    return h.endsWith('.local') ? h : `${h}.local`;
  }
}

/** IPv4 addresses on private networks (home Wi-Fi, Ethernet), not loopback or VPN-style public ones. */
function privateAddresses(): string[] {
  const out: string[] = [];
  for (const addrs of Object.values(networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) out.push(a.address);
    }
  }
  return out;
}

async function shutdown(): Promise<void> {
  for (const s of servers) s.close();
  await closePage();
  await ocr.terminate();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

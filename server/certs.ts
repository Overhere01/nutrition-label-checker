/**
 * Local HTTPS for phone access. A phone only runs the service worker (offline, install) over
 * HTTPS, so the server needs a certificate the phone trusts.
 *
 * - A private certificate authority, made once. The phone installs and trusts it.
 *   It is name-constrained: it can only vouch for *.local names and private network
 *   addresses, so even if its key leaked it couldn't impersonate a real website.
 * - A server certificate for this Mac's .local name and Wi-Fi address, signed by that
 *   authority. Remade (without touching the authority) when the address changes, so the
 *   phone doesn't need to install anything again.
 *
 * Files live in .certs/ (gitignored), keys readable only by you.
 */
import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Certs {
  key: Buffer;
  cert: Buffer;
  /** The authority's certificate, for the phone to install (public, safe to serve). */
  caCert: Buffer;
  caFingerprint: string;
}

/** Apple rejects server certificates valid for more than 825 days; 397 keeps within the stricter public limit too. */
const SERVER_DAYS = 397;
const CA_DAYS = 3650;
const PERMITTED = [
  'DNS:.local',
  'DNS:localhost',
  'IP:10.0.0.0/255.0.0.0',
  'IP:172.16.0.0/255.240.0.0',
  'IP:192.168.0.0/255.255.0.0',
  'IP:127.0.0.0/255.0.0.0',
];

export function ensureCerts(dir: string, names: string[], ips: string[], openssl = 'openssl'): Certs {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const caKey = join(dir, 'ca.key');
  const caCrt = join(dir, 'ca.crt');
  const key = join(dir, 'server.key');
  const crt = join(dir, 'server.crt');
  const run = (args: string[]) => execFileSync(openssl, args, { stdio: ['ignore', 'pipe', 'pipe'] });

  if (!existsSync(caKey) || !existsSync(caCrt)) {
    const conf = join(dir, 'ca.cnf');
    writeFileSync(
      conf,
      [
        '[req]',
        'distinguished_name = dn',
        'prompt = no',
        'x509_extensions = ext',
        '[dn]',
        'CN = Nutrition Label Checker local CA',
        'O = Nutrition Label Checker (this Mac only)',
        '[ext]',
        'basicConstraints = critical, CA:TRUE, pathlen:0',
        'keyUsage = critical, keyCertSign, cRLSign',
        'subjectKeyIdentifier = hash',
        `nameConstraints = critical, ${PERMITTED.map((p) => `permitted;${p}`).join(', ')}`,
        '',
      ].join('\n'),
    );
    run(['req', '-x509', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', caKey, '-out', caCrt, '-days', String(CA_DAYS), '-sha256', '-config', conf]);
    rmSync(conf);
    chmodSync(caKey, 0o600);
    rmSync(crt, { force: true }); // a new authority means a new server certificate
  }

  if (!serverCertCovers(crt, caCrt, names, ips)) {
    const csr = join(dir, 'server.csr');
    const ext = join(dir, 'server.ext');
    run(['req', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', key, '-out', csr, '-subj', `/CN=${names[0] ?? 'localhost'}`]);
    writeFileSync(
      ext,
      [
        'basicConstraints = critical, CA:FALSE',
        'keyUsage = critical, digitalSignature',
        'extendedKeyUsage = serverAuth',
        `subjectAltName = ${[...names.map((n) => `DNS:${n}`), ...ips.map((ip) => `IP:${ip}`)].join(', ')}`,
        '',
      ].join('\n'),
    );
    run(['x509', '-req', '-in', csr, '-CA', caCrt, '-CAkey', caKey, '-CAcreateserial', '-out', crt, '-days', String(SERVER_DAYS), '-sha256', '-extfile', ext]);
    rmSync(csr);
    rmSync(ext);
    rmSync(join(dir, 'ca.srl'), { force: true });
    chmodSync(key, 0o600);
  }

  const caCert = readFileSync(caCrt);
  return {
    key: readFileSync(key),
    cert: readFileSync(crt),
    caCert,
    caFingerprint: new X509Certificate(caCert).fingerprint256,
  };
}

/** True when the existing server certificate was signed by this authority, names every name and address, and has 30+ days left. */
export function serverCertCovers(crtPath: string, caPath: string, names: string[], ips: string[]): boolean {
  if (!existsSync(crtPath) || !existsSync(caPath)) return false;
  try {
    const cert = new X509Certificate(readFileSync(crtPath));
    const ca = new X509Certificate(readFileSync(caPath));
    if (!cert.verify(ca.publicKey)) return false;
    if (new Date(cert.validTo).getTime() - Date.now() < 30 * 86400_000) return false;
    const san = (cert.subjectAltName ?? '').split(',').map((s) => s.trim());
    return names.every((n) => san.includes(`DNS:${n}`)) && ips.every((ip) => san.includes(`IP Address:${ip}`));
  } catch {
    return false;
  }
}

/**
 * The phone setup page, served over plain HTTP on the Wi-Fi (the phone can't use HTTPS until it
 * trusts the certificate). It serves only this page and the authority's certificate, which is
 * public; nothing here reads photos or reveals the pairing code.
 */
import { createHash, X509Certificate } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export interface SetupInfo {
  appUrls: string[];
  caCert: Buffer;
  caFingerprint: string;
}

export function createSetup(info: SetupInfo) {
  const page = setupPage(info);
  const profile = Buffer.from(mobileConfig(info.caCert));
  return (req: IncomingMessage, res: ServerResponse): void => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    // iPhone/iPad: a configuration profile, which Safari offers to install. Sent inline: marked
    // as an attachment, Safari saves it to Files instead and nothing offers to install it.
    if (path === '/label-checker.mobileconfig') {
      res.writeHead(200, { 'Content-Type': 'application/x-apple-aspen-config', 'Content-Length': profile.length, 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : profile);
      return;
    }
    // Android (and anything else): the certificate itself.
    if (path === '/label-checker-ca.crt') {
      res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert', 'Content-Length': info.caCert.length, 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : info.caCert);
      return;
    }
    if (path === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : page);
      return;
    }
    res.writeHead(302, { Location: '/' }).end();
  };
}

function setupPage({ appUrls, caFingerprint }: SetupInfo): string {
  const [main, ...others] = appUrls;
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Set up Nutrition Label Checker on this phone</title>
<style>
  body { font: 17px/1.5 -apple-system, system-ui, sans-serif; color: #1d232a; background: #f6f7f9; margin: 0; padding: 20px; }
  main { max-width: 560px; margin: 0 auto; }
  h1 { font-size: 24px; line-height: 1.2; }
  ol { padding-left: 22px; }
  li { margin-bottom: 14px; }
  .button { display: inline-block; background: #1f5fbf; color: #fff; text-decoration: none; font-weight: 600; padding: 10px 16px; border-radius: 8px; margin-top: 6px; }
  .path { font-weight: 600; }
  code { font: 12px ui-monospace, Menlo, monospace; word-break: break-all; }
  .note { font-size: 14px; color: #5b6672; }
</style>
</head>
<body>
<main>
<h1>Set up Nutrition Label Checker on this phone</h1>
<p>Your Mac reads the label photos. These steps let this phone talk to it securely, once.</p>
<ol>
  <li>Download the certificate for your Mac (this page must be open in <b>Safari</b>; other iPhone browsers can't install it):<br>
    <a class="button" href="/label-checker.mobileconfig">Download certificate</a><br>
    <span class="note">Tap <b>Allow</b> when asked about a configuration profile, then <b>Close</b>.</span></li>
  <li>Install it: open <span class="path">Settings</span> and tap <b>Profile Downloaded</b> near the top (or go to
    <span class="path">Settings → General → VPN &amp; Device Management</span>), tap
    <b>Nutrition Label Checker local CA</b>, then <b>Install</b> and enter your passcode.
    <br><span class="note">It's marked "Not Verified" because your Mac made it, not a company; that's expected.</span></li>
  <li>Trust it: open <span class="path">Settings → General → About → Certificate Trust Settings</span> and turn on
    <b>Nutrition Label Checker local CA</b>.
    <br><span class="note">It can only vouch for devices on your home network, not for real websites.</span></li>
  <li>Open the app, then enter the 6-digit code shown in the terminal on your Mac:<br>
    <a class="button" href="${esc(main ?? '/')}">Open the app</a>
    ${others.length ? `<br><span class="note">If that doesn't open, try ${others.map((u) => `<a href="${esc(u)}">${esc(u)}</a>`).join(' or ')}.</span>` : ''}</li>
  <li>Add it to your Home Screen: tap <b>Share</b>, then <b>Add to Home Screen</b>.</li>
</ol>
<p class="note">Android: <a href="/label-checker-ca.crt">download the certificate</a>, then install it under Settings → Security → Encryption &amp; credentials → Install a certificate → CA certificate.</p>
<p class="note">Certificate fingerprint (SHA-256), to compare with the one shown on your Mac:<br><code>${esc(caFingerprint)}</code></p>
</main>
</body>
</html>
`;
}

/**
 * An iOS configuration profile holding the authority's certificate (payload type
 * com.apple.security.root). Its identifiers come from the certificate, so downloading it again
 * replaces the same profile rather than adding a second one.
 */
export function mobileConfig(caCertPem: Buffer): string {
  const der = new X509Certificate(caCertPem).raw;
  const uuid = (salt: string) => {
    const h = createHash('sha256').update(salt).update(der).digest('hex');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`.toUpperCase();
  };
  const b64 = der.toString('base64').replace(/(.{64})/g, '$1\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadCertificateFileName</key>
      <string>label-checker-ca.cer</string>
      <key>PayloadContent</key>
      <data>
${b64}
      </data>
      <key>PayloadDescription</key>
      <string>Lets this device connect securely to Nutrition Label Checker on your Mac.</string>
      <key>PayloadDisplayName</key>
      <string>Nutrition Label Checker local CA</string>
      <key>PayloadIdentifier</key>
      <string>local.nutrition-label-checker.ca.cert</string>
      <key>PayloadType</key>
      <string>com.apple.security.root</string>
      <key>PayloadUUID</key>
      <string>${uuid('cert')}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
    </dict>
  </array>
  <key>PayloadDescription</key>
  <string>Lets this device connect securely to Nutrition Label Checker on your Mac. It can only vouch for devices on your home network.</string>
  <key>PayloadDisplayName</key>
  <string>Nutrition Label Checker local CA</string>
  <key>PayloadIdentifier</key>
  <string>local.nutrition-label-checker.ca</string>
  <key>PayloadRemovalDisallowed</key>
  <false/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>${uuid('profile')}</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>
`;
}

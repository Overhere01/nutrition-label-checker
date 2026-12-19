/**
 * `npm run icons`: draws the app icons into public/icons/. A white Nutrition Facts card with
 * rules and a check mark, on the app's blue.
 *
 * - icon-*.png: rounded square, for browsers and desktop installs.
 * - maskable-*.png: full-bleed square with the card inside the central 80% safe zone, for
 *   Android launchers that crop icons to their own shape.
 * - apple-touch-icon.png: full-bleed 180 px; iOS rounds the corners itself.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas';

const BLUE = '#1f5fbf';
const INK = '#1d232a';
const GREEN = '#1d7a46';
const OUT = new URL('../../public/icons/', import.meta.url);

function draw(size: number, opts: { rounded: boolean; safe: number }): Buffer {
  const c = createCanvas(size, size);
  const ctx = c.getContext('2d');
  ctx.fillStyle = BLUE;
  if (opts.rounded) {
    roundRect(ctx, 0, 0, size, size, size * 0.22);
    ctx.fill();
  } else {
    ctx.fillRect(0, 0, size, size);
  }

  // The card, centred within the safe zone.
  const zone = size * opts.safe;
  const cw = zone * 0.62;
  const ch = zone * 0.8;
  const x = (size - cw) / 2;
  const y = (size - ch) / 2;
  ctx.fillStyle = '#ffffff';
  roundRect(ctx, x, y, cw, ch, cw * 0.08);
  ctx.fill();

  // "Nutrition Facts" bar, a thick rule, and thinner rows.
  const pad = cw * 0.13;
  const lw = cw - pad * 2;
  ctx.fillStyle = INK;
  ctx.fillRect(x + pad, y + ch * 0.1, lw * 0.85, ch * 0.075);
  ctx.fillRect(x + pad, y + ch * 0.25, lw, ch * 0.035);
  for (let i = 0; i < 4; i++) {
    ctx.fillRect(x + pad, y + ch * (0.36 + i * 0.1), lw * (i % 2 ? 0.55 : 0.7), ch * 0.03);
  }

  // Check mark in a green disc, overlapping the card's lower right corner.
  const r = zone * 0.17;
  const cx = x + cw - r * 0.35;
  const cy = y + ch - r * 0.35;
  ctx.fillStyle = GREEN;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = r * 0.28;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.45, cy + r * 0.02);
  ctx.lineTo(cx - r * 0.1, cy + r * 0.38);
  ctx.lineTo(cx + r * 0.5, cy - r * 0.35);
  ctx.stroke();

  return c.toBuffer('image/png');
}

function roundRect(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

mkdirSync(OUT, { recursive: true });
const files: [string, Buffer][] = [
  ['icon-192.png', draw(192, { rounded: true, safe: 0.9 })],
  ['icon-512.png', draw(512, { rounded: true, safe: 0.9 })],
  ['maskable-192.png', draw(192, { rounded: false, safe: 0.72 })],
  ['maskable-512.png', draw(512, { rounded: false, safe: 0.72 })],
  ['apple-touch-icon.png', draw(180, { rounded: false, safe: 0.8 })],
  ['favicon-32.png', draw(32, { rounded: true, safe: 0.95 })],
];
for (const [name, png] of files) writeFileSync(new URL(name, OUT), png);
console.log(`wrote ${files.length} icons to public/icons/`);

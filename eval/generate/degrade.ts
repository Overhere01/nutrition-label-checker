import { createRng, type Rng } from './prng';

/** RGBA pixels, row-major, the same layout as canvas ImageData. */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export type DegradationKind = 'curve' | 'skew' | 'glare' | 'lowLight' | 'blur';

export interface DegradationRequest {
  kind: DegradationKind;
  /** 0..1, default 0.5. Scales every sampled parameter. */
  severity?: number;
}

/** What was actually applied, with the sampled parameters, for the ground-truth file. */
export interface AppliedDegradation {
  kind: DegradationKind;
  severity: number;
  params: Record<string, number>;
}

/** Applied in this order whatever order they were requested in: geometry, then light, then optics. */
export const PIPELINE_ORDER: DegradationKind[] = ['curve', 'skew', 'glare', 'lowLight', 'blur'];

/** Colour of whatever is behind the panel (a shelf, a counter) where geometry exposes it. */
export const BACKGROUND: [number, number, number] = [92, 88, 82];

export function applyDegradations(
  input: Pixels,
  requests: DegradationRequest[],
  seed: number,
): { pixels: Pixels; applied: AppliedDegradation[] } {
  const rng = createRng(seed);
  const applied: AppliedDegradation[] = [];
  let pixels = input;
  const byKind = new Map(requests.map((r) => [r.kind, r]));
  for (const kind of PIPELINE_ORDER) {
    // Draw from the RNG for every step, requested or not, so one step's parameters don't depend on which others ran.
    const stepRng = createRng(Math.floor(rng.next() * 2 ** 32));
    const request = byKind.get(kind);
    if (!request) continue;
    const severity = clamp01(request.severity ?? 0.5);
    const result = STEPS[kind](pixels, severity, stepRng);
    pixels = result.pixels;
    applied.push({ kind, severity, params: result.params });
  }
  return { pixels, applied };
}

type Step = (p: Pixels, severity: number, rng: Rng) => { pixels: Pixels; params: Record<string, number> };

const STEPS: Record<DegradationKind, Step> = {
  /** Label wrapped around a can or bottle: edges squeezed and shaded, top and bottom bowed. */
  curve(p, sev, rng) {
    const theta = 0.35 + 0.95 * sev * rng.range(0.7, 1); // half the arc the label covers, radians
    const bow = 0.04 * sev * rng.range(0.5, 1) * rng.sign(); // vertical bow as a share of height
    const { width: w, height: h } = p;
    const out = blank(w, h);
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const xn = (2 * x) / (w - 1) - 1; // -1..1 across the visible cylinder
        const phi = Math.asin(Math.max(-1, Math.min(1, xn * sinT)));
        const srcX = ((phi / theta + 1) / 2) * (w - 1);
        const depth = (Math.cos(phi) - cosT) / (1 - cosT); // 1 at the middle, 0 at the edges
        // Seen from slightly above or below, the middle of each line sits higher or lower than its ends.
        const srcY = y - bow * h * depth;
        const shade = 0.55 + 0.45 * Math.cos(phi);
        sample(p, srcX, srcY, out, x, y, shade);
      }
    }
    return { pixels: out, params: { theta, bow } };
  },

  /** Photo taken at an angle: rotation, shear and a keystone (one side farther away). */
  skew(p, sev, rng) {
    const rotation = rng.sign() * rng.range(0.3, 1) * 10 * sev * (Math.PI / 180);
    const shear = rng.sign() * rng.range(0.3, 1) * 0.2 * sev;
    const keystone = rng.sign() * rng.range(0.3, 1) * 0.25 * sev;
    const margin = Math.round(Math.max(p.width, p.height) * 0.12 * (0.3 + sev));
    const w = p.width + 2 * margin;
    const h = p.height + 2 * margin;
    const out = blank(w, h);
    const cx = w / 2;
    const cy = h / 2;
    const cos = Math.cos(-rotation);
    const sin = Math.sin(-rotation);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // Inverse map: undo rotation, then shear, then keystone.
        let u = (x - cx) * cos - (y - cy) * sin;
        const v = (x - cx) * sin + (y - cy) * cos;
        u -= shear * v;
        const k = 1 + keystone * (v / (p.height / 2));
        u /= k;
        sample(p, u + p.width / 2, v + p.height / 2, out, x, y, 1);
      }
    }
    return { pixels: out, params: { rotationDeg: (rotation * 180) / Math.PI, shear, keystone, margin } };
  },

  /** Specular highlight from a light or window: one or two soft blown-out blobs. */
  glare(p, sev, rng) {
    const out = copy(p);
    const { width: w, height: h } = p;
    const blobs = sev > 0.6 && rng.next() < 0.6 ? 2 : 1;
    const params: Record<string, number> = { blobs };
    for (let b = 0; b < blobs; b++) {
      const cx = rng.range(0.15, 0.85) * w;
      const cy = rng.range(0.15, 0.85) * h;
      const rx = rng.range(0.12, 0.3) * w * (0.5 + sev);
      const ry = rx * rng.range(0.4, 1.1);
      const strength = 0.5 + 0.5 * sev * rng.range(0.7, 1);
      Object.assign(params, { [`cx${b}`]: cx, [`cy${b}`]: cy, [`rx${b}`]: rx, [`ry${b}`]: ry, [`strength${b}`]: strength });
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
          if (d > 9) continue;
          // Flat-topped falloff: a saturated core with a soft edge, like a real highlight.
          const a = Math.min(1, strength * 1.4 * Math.exp(-d * 1.2));
          const i = (y * w + x) * 4;
          for (let c = 0; c < 3; c++) out.data[i + c] = out.data[i + c]! + (255 - out.data[i + c]!) * a;
        }
      }
    }
    return { pixels: out, params };
  },

  /** Dim indoor light: darker, warmer, lower contrast, with sensor noise. */
  lowLight(p, sev, rng) {
    const out = copy(p);
    const exposure = 1 - 0.65 * sev * rng.range(0.8, 1);
    const gamma = 1 + 0.6 * sev;
    const noise = 4 + 14 * sev;
    const warm = 1 + 0.08 * sev;
    const tint = [warm, 1, 2 - warm];
    for (let i = 0; i < out.data.length; i += 4) {
      const grain = rng.normal() * noise;
      for (let c = 0; c < 3; c++) {
        const v = out.data[i + c]! / 255;
        out.data[i + c] = 255 * Math.pow(v, gamma) * exposure * tint[c]! + grain;
      }
    }
    return { pixels: out, params: { exposure, gamma, noise } };
  },

  /** Out-of-focus or shaky camera: Gaussian blur approximated by three box blurs. */
  blur(p, sev, rng) {
    // Scales up for large images, never below the strength used for a 600 px one.
    const sigma = (0.6 + 3.2 * sev * rng.range(0.7, 1)) * Math.max(1, p.width / 600);
    return { pixels: gaussianBlur(p, sigma), params: { sigma } };
  },
};

export function gaussianBlur(p: Pixels, sigma: number): Pixels {
  // Box sizes for 3 passes approximating a Gaussian (Kovesi's method).
  const n = 3;
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
  const sizes = Array.from({ length: n }, (_, i) => (i < m ? wl : wl + 2));
  let cur = copy(p);
  for (const size of sizes) {
    const r = Math.max(0, (size - 1) / 2);
    if (r === 0) continue;
    cur = boxBlur(boxBlur(cur, r, true), r, false);
  }
  return cur;
}

function boxBlur(p: Pixels, r: number, horizontal: boolean): Pixels {
  const { width: w, height: h, data } = p;
  const out = blank(w, h);
  const len = horizontal ? w : h;
  const lines = horizontal ? h : w;
  const step = horizontal ? 4 : w * 4;
  const norm = 1 / (2 * r + 1);
  for (let line = 0; line < lines; line++) {
    const base = horizontal ? line * w * 4 : line * 4;
    for (let c = 0; c < 4; c++) {
      let acc = 0;
      // Clamp at the edges.
      for (let k = -r; k <= r; k++) acc += data[base + clampIdx(k, len) * step + c]!;
      for (let i = 0; i < len; i++) {
        out.data[base + i * step + c] = acc * norm;
        acc += data[base + clampIdx(i + r + 1, len) * step + c]! - data[base + clampIdx(i - r, len) * step + c]!;
      }
    }
  }
  return out;
}

function clampIdx(i: number, len: number): number {
  return i < 0 ? 0 : i >= len ? len - 1 : i;
}

/** Bilinear sample of `src` at (sx, sy), written to `dst` at (dx, dy); outside the source is background. */
function sample(src: Pixels, sx: number, sy: number, dst: Pixels, dx: number, dy: number, shade: number): void {
  const o = (dy * dst.width + dx) * 4;
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  if (x0 < -1 || y0 < -1 || x0 >= src.width || y0 >= src.height) {
    dst.data[o] = BACKGROUND[0];
    dst.data[o + 1] = BACKGROUND[1];
    dst.data[o + 2] = BACKGROUND[2];
    dst.data[o + 3] = 255;
    return;
  }
  const fx = sx - x0;
  const fy = sy - y0;
  for (let c = 0; c < 3; c++) {
    const v00 = px(src, x0, y0, c);
    const v10 = px(src, x0 + 1, y0, c);
    const v01 = px(src, x0, y0 + 1, c);
    const v11 = px(src, x0 + 1, y0 + 1, c);
    const v = v00 * (1 - fx) * (1 - fy) + v10 * fx * (1 - fy) + v01 * (1 - fx) * fy + v11 * fx * fy;
    dst.data[o + c] = v * shade;
  }
  dst.data[o + 3] = 255;
}

function px(p: Pixels, x: number, y: number, c: number): number {
  if (x < 0 || y < 0 || x >= p.width || y >= p.height) return BACKGROUND[c]!;
  return p.data[(y * p.width + x) * 4 + c]!;
}

function blank(width: number, height: number): Pixels {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

function copy(p: Pixels): Pixels {
  return { width: p.width, height: p.height, data: new Uint8ClampedArray(p.data) };
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

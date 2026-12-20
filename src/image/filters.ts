/**
 * Image filters for OCR preprocessing. Pure functions on RGBA pixel buffers
 * (the same layout as canvas ImageData), so they run in the browser and in Node.
 */

/** RGBA pixels, row-major, the same layout as canvas ImageData. */
export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** One channel of float values, 0..255. */
export interface Gray {
  width: number;
  height: number;
  data: Float32Array;
}

export function toGray(p: Pixels): Gray {
  const out = new Float32Array(p.width * p.height);
  for (let i = 0, j = 0; j < out.length; i += 4, j++) {
    out[j] = 0.299 * p.data[i]! + 0.587 * p.data[i + 1]! + 0.114 * p.data[i + 2]!;
  }
  return { width: p.width, height: p.height, data: out };
}

/** A part of the photo, given as fractions of its width and height. */
export function cropPixels(p: Pixels, x0: number, y0: number, x1: number, y1: number): Pixels {
  const X0 = Math.round(x0 * p.width), Y0 = Math.round(y0 * p.height);
  const X1 = Math.max(X0 + 1, Math.round(x1 * p.width)), Y1 = Math.max(Y0 + 1, Math.round(y1 * p.height));
  const w = X1 - X0, h = Y1 - Y0;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) data.set(p.data.subarray(((Y0 + y) * p.width + X0) * 4, ((Y0 + y) * p.width + X1) * 4), y * w * 4);
  return { width: w, height: h, data };
}

export function grayToPixels(g: Gray): Pixels {
  const data = new Uint8ClampedArray(g.width * g.height * 4);
  for (let j = 0, i = 0; j < g.data.length; j++, i += 4) {
    const v = g.data[j]!;
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
    data[i + 3] = 255;
  }
  return { width: g.width, height: g.height, data };
}

/** Bicubic (Catmull-Rom) resize by a scale factor. */
export function resize(g: Gray, scale: number): Gray {
  const width = Math.max(1, Math.round(g.width * scale));
  const height = Math.max(1, Math.round(g.height * scale));
  const out = new Float32Array(width * height);
  const at = (x: number, y: number) =>
    g.data[Math.min(g.height - 1, Math.max(0, y)) * g.width + Math.min(g.width - 1, Math.max(0, x))]!;
  const cubic = (p0: number, p1: number, p2: number, p3: number, t: number) =>
    p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
  for (let y = 0; y < height; y++) {
    const sy = (y + 0.5) / scale - 0.5;
    const y0 = Math.floor(sy);
    const ty = sy - y0;
    for (let x = 0; x < width; x++) {
      const sx = (x + 0.5) / scale - 0.5;
      const x0 = Math.floor(sx);
      const tx = sx - x0;
      const rows = [-1, 0, 1, 2].map((dy) =>
        cubic(at(x0 - 1, y0 + dy), at(x0, y0 + dy), at(x0 + 1, y0 + dy), at(x0 + 2, y0 + dy), tx),
      ) as [number, number, number, number];
      out[y * width + x] = cubic(rows[0], rows[1], rows[2], rows[3], ty);
    }
  }
  return { width, height, data: out };
}

/** Rotates a quarter turn: clockwise when `clockwise`, else counter-clockwise. */
export function rotate90(g: Gray, clockwise: boolean): Gray {
  const { width: w, height: h } = g;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Clockwise: source (x, y) lands at (h-1-y, x) in an h-wide image.
      const nx = clockwise ? h - 1 - y : y;
      const ny = clockwise ? x : w - 1 - x;
      out[ny * h + nx] = g.data[y * w + x]!;
    }
  }
  return { width: h, height: w, data: out };
}

/** Gaussian blur approximated by three box blurs (Kovesi). */
export function gaussianBlurGray(g: Gray, sigma: number): Gray {
  const n = 3;
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
  let cur = g;
  for (let i = 0; i < n; i++) {
    const r = Math.max(0, ((i < m ? wl : wl + 2) - 1) / 2);
    if (r > 0) cur = boxBlur(boxBlur(cur, r, true), r, false);
  }
  return cur === g ? { ...g, data: new Float32Array(g.data) } : cur;
}

function boxBlur(g: Gray, r: number, horizontal: boolean): Gray {
  const { width: w, height: h, data } = g;
  const out = new Float32Array(w * h);
  const len = horizontal ? w : h;
  const lines = horizontal ? h : w;
  const step = horizontal ? 1 : w;
  const norm = 1 / (2 * r + 1);
  const clamp = (i: number) => (i < 0 ? 0 : i >= len ? len - 1 : i);
  for (let line = 0; line < lines; line++) {
    const base = horizontal ? line * w : line;
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += data[base + clamp(k) * step]!;
    for (let i = 0; i < len; i++) {
      out[base + i * step] = acc * norm;
      acc += data[base + clamp(i + r + 1) * step]! - data[base + clamp(i - r) * step]!;
    }
  }
  return { width: w, height: h, data: out };
}

/** Unsharp mask: original + amount × (original − blurred). */
export function unsharpMask(g: Gray, sigma: number, amount: number): Gray {
  const blurred = gaussianBlurGray(g, sigma);
  const out = new Float32Array(g.data.length);
  for (let i = 0; i < out.length; i++) {
    out[i] = clamp255(g.data[i]! + amount * (g.data[i]! - blurred.data[i]!));
  }
  return { width: g.width, height: g.height, data: out };
}

/**
 * Richardson-Lucy deconvolution with a Gaussian point-spread function: undoes a
 * known Gaussian blur. More iterations sharpen more and amplify noise more.
 */
export function richardsonLucy(g: Gray, sigma: number, iterations: number): Gray {
  const eps = 1e-3;
  const observed = new Float32Array(g.data.length);
  for (let i = 0; i < observed.length; i++) observed[i] = g.data[i]! + 1; // keep away from zero
  let estimate: Gray = { width: g.width, height: g.height, data: new Float32Array(observed) };
  for (let it = 0; it < iterations; it++) {
    const reblurred = gaussianBlurGray(estimate, sigma);
    const ratio = new Float32Array(observed.length);
    for (let i = 0; i < ratio.length; i++) ratio[i] = observed[i]! / Math.max(eps, reblurred.data[i]!);
    // The Gaussian is symmetric, so its adjoint is itself.
    const correction = gaussianBlurGray({ width: g.width, height: g.height, data: ratio }, sigma);
    const next = new Float32Array(observed.length);
    for (let i = 0; i < next.length; i++) next[i] = Math.min(400, estimate.data[i]! * correction.data[i]!);
    estimate = { width: g.width, height: g.height, data: next };
  }
  for (let i = 0; i < estimate.data.length; i++) estimate.data[i] = clamp255(estimate.data[i]! - 1);
  return estimate;
}

/**
 * Estimates blur from edge sharpness: the ratio of the strongest gradients to the
 * contrast between light and dark. Returns an approximate Gaussian sigma in pixels.
 */
export function estimateBlurSigma(g: Gray): number {
  const { width: w, height: h, data } = g;
  const grads: number[] = [];
  for (let y = 1; y < h - 1; y += 2) {
    for (let x = 1; x < w - 1; x += 2) {
      const i = y * w + x;
      const gx = data[i + 1]! - data[i - 1]!;
      const gy = data[i + w]! - data[i - w]!;
      grads.push(Math.hypot(gx, gy) / 2);
    }
  }
  grads.sort((a, b) => a - b);
  const sorted = Array.from(data).sort((a, b) => a - b);
  const dark = sorted[Math.floor(sorted.length * 0.02)]!;
  const light = sorted[Math.floor(sorted.length * 0.9)]!;
  const contrast = Math.max(1, light - dark);
  const peak = grads[Math.floor(grads.length * 0.995)]!;
  // A step edge of height C blurred by a Gaussian of sigma s has peak slope C / (s·√(2π)).
  return contrast / (Math.max(1e-3, peak) * Math.sqrt(2 * Math.PI));
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

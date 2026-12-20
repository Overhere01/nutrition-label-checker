import { describe, expect, it } from 'vitest';
import {
  estimateBlurSigma,
  gaussianBlurGray,
  grayToPixels,
  resize,
  richardsonLucy,
  rotate90,
  toGray,
  unsharpMask,
  type Gray,
} from './filters';

/** Black vertical bars on white, like strokes of text. */
function bars(width = 120, height = 40): Gray {
  const data = new Float32Array(width * height).fill(255);
  for (let y = 0; y < height; y++) for (let x = 10; x < width - 10; x++) if (Math.floor(x / 6) % 3 === 0) data[y * width + x] = 0;
  return { width, height, data };
}

/** Mean absolute difference from the sharp original. */
const error = (a: Gray, b: Gray) => a.data.reduce((s, v, i) => s + Math.abs(v - b.data[i]!), 0) / a.data.length;

describe('toGray / grayToPixels', () => {
  it('round-trips a grey image', () => {
    const g = bars(20, 4);
    const back = toGray(grayToPixels(g));
    expect(Array.from(back.data).map(Math.round)).toEqual(Array.from(g.data));
  });
});

describe('resize', () => {
  it('scales dimensions and keeps a flat image flat', () => {
    const flat: Gray = { width: 10, height: 6, data: new Float32Array(60).fill(128) };
    const r = resize(flat, 2);
    expect([r.width, r.height]).toEqual([20, 12]);
    expect(r.data.every((v) => Math.abs(v - 128) < 1e-3)).toBe(true);
  });
});

describe('unsharpMask', () => {
  it('brings a blurred image closer to the sharp one and stays within 0..255', () => {
    const sharp = bars();
    const blurred = gaussianBlurGray(sharp, 1.5);
    const restored = unsharpMask(blurred, 1.5, 2);
    expect(error(restored, sharp)).toBeLessThan(error(blurred, sharp));
    expect(restored.data.every((v) => v >= 0 && v <= 255)).toBe(true);
  });
});

describe('richardsonLucy', () => {
  it('undoes a known Gaussian blur better than doing nothing', () => {
    const sharp = bars();
    const blurred = gaussianBlurGray(sharp, 2);
    expect(error(richardsonLucy(blurred, 2, 10), sharp)).toBeLessThan(error(blurred, sharp) * 0.8);
  });
});

describe('estimateBlurSigma', () => {
  it('tracks a known blur and reads a sharp image as sharp', () => {
    const sharp = bars(240, 60);
    expect(estimateBlurSigma(sharp)).toBeLessThan(1);
    for (const sigma of [1.5, 2.5, 3.5]) {
      const est = estimateBlurSigma(gaussianBlurGray(sharp, sigma));
      expect(est).toBeGreaterThan(sigma * 0.7);
      expect(est).toBeLessThan(sigma * 1.4);
    }
  });
});

describe('rotate90', () => {
  const g: Gray = { width: 3, height: 2, data: Float32Array.from([1, 2, 3, 4, 5, 6]) };
  it('turns clockwise', () => {
    // 1 2 3      4 1
    // 4 5 6  ->  5 2
    //            6 3
    expect(rotate90(g, true)).toEqual({ width: 2, height: 3, data: Float32Array.from([4, 1, 5, 2, 6, 3]) });
  });
  it('turns counter-clockwise, and back', () => {
    expect(rotate90(g, false)).toEqual({ width: 2, height: 3, data: Float32Array.from([3, 6, 2, 5, 1, 4]) });
    expect(rotate90(rotate90(g, true), false)).toEqual(g);
  });
});

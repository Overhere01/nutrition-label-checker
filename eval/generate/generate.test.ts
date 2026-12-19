import { describe, expect, it } from 'vitest';
import { loadImage } from '@napi-rs/canvas';
import { applyDegradations, gaussianBlur, PIPELINE_ORDER, type DegradationKind, type Pixels } from './degrade';
import { generateSample } from './generate';
import { percentDailyValue } from './panel';
import { PANELS } from './panels';
import { createRng } from './prng';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const small = (id: string, seed: number, kinds: DegradationKind[] = []) =>
  generateSample({ id, panel: PANELS.wholeWheatBread, seed, scale: 1, degradations: kinds.map((kind) => ({ kind })) });

function solid(width: number, height: number, value: number): Pixels {
  return { width, height, data: new Uint8ClampedArray(width * height * 4).fill(value) };
}

describe('createRng', () => {
  it('repeats for the same seed and differs across seeds', () => {
    const a = createRng(42);
    const b = createRng(42);
    const c = createRng(43);
    const seqA = [a.next(), a.next(), a.next()];
    expect([b.next(), b.next(), b.next()]).toEqual(seqA);
    expect(c.next()).not.toBe(seqA[0]);
    for (const v of seqA) expect(v).toBeGreaterThanOrEqual(0), expect(v).toBeLessThan(1);
  });
});

describe('percentDailyValue', () => {
  it('rounds to the nearest whole percent of the FDA Daily Value', () => {
    expect(percentDailyValue('totalFatG', 8)).toBe(10);
    expect(percentDailyValue('sodiumMg', 160)).toBe(7);
    expect(percentDailyValue('addedSugarsG', 10)).toBe(20);
  });
});

describe('generateSample', () => {
  it('produces a decodable PNG with ground truth matching the panel', async () => {
    const { png, truth } = small('t', 1);
    expect(png.subarray(0, 8)).toEqual(PNG_SIGNATURE);
    const img = await loadImage(png);
    expect([img.width, img.height]).toEqual([truth.width, truth.height]);
    expect(truth.facts.calories).toBe(110);
    expect(truth.facts).not.toHaveProperty('micronutrients');
    expect(truth.degradations).toEqual([]);
  });

  it('is byte-for-byte deterministic for the same seed', () => {
    const kinds: DegradationKind[] = ['curve', 'skew', 'glare', 'lowLight', 'blur'];
    expect(small('a', 7, kinds).png.equals(small('a', 7, kinds).png)).toBe(true);
  });

  it('gives different images for different seeds', () => {
    expect(small('a', 1, ['skew', 'glare']).png.equals(small('a', 2, ['skew', 'glare']).png)).toBe(false);
  });

  it('records each degradation with its sampled parameters, in pipeline order', () => {
    const { truth } = small('a', 3, ['blur', 'curve', 'glare']);
    expect(truth.degradations.map((d) => d.kind)).toEqual(['curve', 'glare', 'blur']);
    for (const d of truth.degradations) expect(Object.keys(d.params).length).toBeGreaterThan(0);
  });

  it('keeps one degradation’s parameters the same when others are added', () => {
    const alone = small('a', 9, ['glare']).truth.degradations[0]!;
    const withOthers = small('a', 9, ['curve', 'glare', 'blur']).truth.degradations.find((d) => d.kind === 'glare')!;
    expect(withOthers.params).toEqual(alone.params);
  });
});

describe('applyDegradations', () => {
  const panel = (): Pixels => {
    // Black text-like stripes on white, so geometry and blur have something to move.
    const p = solid(80, 60, 255);
    for (let y = 10; y < 60; y += 10) for (let x = 5; x < 75; x++) p.data.fill(0, (y * 80 + x) * 4, (y * 80 + x) * 4 + 3);
    return p;
  };

  it.each(PIPELINE_ORDER)('%s changes the pixels', (kind) => {
    const input = panel();
    const { pixels } = applyDegradations(input, [{ kind, severity: 0.8 }], 5);
    const same = pixels.width === input.width && pixels.height === input.height && pixels.data.every((v, i) => v === input.data[i]);
    expect(same).toBe(false);
  });

  it('skew enlarges the canvas so corners are not cut off; the others keep the size', () => {
    for (const kind of PIPELINE_ORDER) {
      const { pixels } = applyDegradations(panel(), [{ kind }], 5);
      if (kind === 'skew') expect(pixels.width).toBeGreaterThan(80);
      else expect([pixels.width, pixels.height]).toEqual([80, 60]);
    }
  });

  it('low light darkens and glare brightens', () => {
    const mean = (p: Pixels) => p.data.reduce((a, v, i) => (i % 4 === 3 ? a : a + v), 0) / (p.width * p.height * 3);
    const grey = solid(60, 60, 128);
    expect(mean(applyDegradations(grey, [{ kind: 'lowLight', severity: 1 }], 1).pixels)).toBeLessThan(100);
    const glared = applyDegradations(grey, [{ kind: 'glare', severity: 1 }], 1).pixels;
    expect(mean(glared)).toBeGreaterThan(130);
    expect(Math.max(...glared.data.filter((_, i) => i % 4 !== 3))).toBeGreaterThan(240);
  });

});

describe('gaussianBlur', () => {
  it('preserves a flat image and spreads a single dot', () => {
    expect(gaussianBlur(solid(20, 20, 200), 2).data.every((v) => Math.abs(v - 200) <= 1)).toBe(true);
    const dot = solid(21, 21, 0);
    dot.data.fill(255, (10 * 21 + 10) * 4, (10 * 21 + 10) * 4 + 3);
    const out = gaussianBlur(dot, 2);
    expect(out.data[(10 * 21 + 10) * 4]!).toBeLessThan(255);
    expect(out.data[(10 * 21 + 12) * 4]!).toBeGreaterThan(0);
  });
});

import { beforeAll, describe, expect, it } from 'vitest';
import { SAMPLES } from '../generate/samples';
import { defaultEngine, type OcrEngine } from './ocr';
import { runEndToEnd, type SampleRun } from './run';

/**
 * End to end: render each synthetic panel, OCR it (Apple Vision on macOS, Tesseract
 * elsewhere; OCR_ENGINE overrides), parse the text, and compare against the values the
 * panel was drawn from.
 *
 * The floors are regression gates set just under what each engine scores today
 * (2026-12-18: Vision 87/91, Tesseract 78/91). Raise them when the pipeline improves.
 * `npm run eval:ocr` also measures a 24-image blur set.
 */
const GATES: Record<OcrEngine, { perfect: string[]; floors: Record<string, number>; total: number }> = {
  vision: {
    perfect: ['cereal-clean', 'cereal-glare', 'bread-skew', 'granola-low-light', 'cereal-curve'],
    floors: { 'yogurt-blur': 10, 'bread-everything': 10 },
    total: 85,
  },
  tesseract: {
    perfect: ['cereal-clean', 'cereal-glare', 'bread-skew', 'granola-low-light'],
    floors: { 'cereal-curve': 10, 'yogurt-blur': 4, 'bread-everything': 9 },
    total: 76,
  },
};
const ENGINE = defaultEngine();
const { perfect: PERFECT, floors: FLOORS, total: TOTAL_FLOOR } = GATES[ENGINE];
/** A wrong value must never be reported this confidently: the app would trust it. */
const TRUSTED = 0.8;

let runs: SampleRun[];
const run = (id: string) => runs.find((r) => r.id === id)!;

describe(`OCR end to end on synthetic panels (${ENGINE})`, () => {
  beforeAll(async () => {
    runs = await runEndToEnd(SAMPLES, ENGINE);
  }, 120_000);

  it.each(PERFECT)('reads every field of %s', (id) => {
    const wrong = run(id).score.fields.filter((f) => f.status !== 'correct');
    expect(wrong).toEqual([]);
  });

  it.each(Object.entries(FLOORS))('reads at least the floor on %s (%i fields)', (id, floor) => {
    expect(run(id).score.correct).toBeGreaterThanOrEqual(floor);
  });

  it(`reads at least ${TOTAL_FLOOR} fields across all samples`, () => {
    const correct = runs.reduce((n, r) => n + r.score.correct, 0);
    expect(correct).toBeGreaterThanOrEqual(TOTAL_FLOOR);
  });

  it('sharpens only the blurry samples', () => {
    const multiPass = runs.filter((r) => r.result.passes.length > 1).map((r) => r.id).sort();
    expect(multiPass).toEqual(['bread-everything', 'yogurt-blur']);
  });

  it(`never reports a wrong value at confidence ${TRUSTED} or above`, () => {
    const confidentlyWrong = runs.flatMap((r) =>
      r.score.fields
        .filter((f) => f.status === 'wrong' && (f.confidence ?? 0) >= TRUSTED)
        .map((f) => `${r.id} ${f.field}: expected ${f.expected}, got ${f.got} @ ${f.confidence}`),
    );
    expect(confidentlyWrong).toEqual([]);
  });

  it('gives correct values higher confidence on average than wrong ones', () => {
    const fields = runs.flatMap((r) => r.score.fields);
    const mean = (s: string) => {
      const xs = fields.filter((f) => f.status === s).map((f) => f.confidence!);
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
    };
    const wrong = mean('wrong');
    if (wrong !== null) expect(mean('correct')!).toBeGreaterThan(wrong);
  });
});

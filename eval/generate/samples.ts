import type { SampleRequest } from './generate';
import { PANELS } from './panels';

/** The samples in public/samples/, also used by the OCR end-to-end test. */
export const SAMPLES: SampleRequest[] = [
  { id: 'cereal-clean', panel: PANELS.cereal, seed: 1 },
  { id: 'cereal-glare', panel: PANELS.cereal, seed: 2, degradations: [{ kind: 'glare', severity: 0.6 }] },
  { id: 'bread-skew', panel: PANELS.wholeWheatBread, seed: 3, degradations: [{ kind: 'skew', severity: 0.7 }] },
  { id: 'yogurt-blur', panel: PANELS.greekYogurt, seed: 4, degradations: [{ kind: 'blur', severity: 0.5 }] },
  { id: 'granola-low-light', panel: PANELS.granolaBar, seed: 5, degradations: [{ kind: 'lowLight', severity: 0.7 }] },
  { id: 'cereal-curve', panel: PANELS.cereal, seed: 6, degradations: [{ kind: 'curve', severity: 0.7 }] },
  {
    id: 'bread-everything',
    panel: PANELS.wholeWheatBread,
    seed: 7,
    degradations: [
      { kind: 'curve', severity: 0.4 },
      { kind: 'skew', severity: 0.4 },
      { kind: 'glare', severity: 0.4 },
      { kind: 'lowLight', severity: 0.4 },
      { kind: 'blur', severity: 0.3 },
    ],
  },
];

/**
 * Blur-only set for measuring deblurring: every panel at three severities and two
 * seeds (24 images). Used by `npm run eval:ocr`, not saved to public/samples/.
 */
export const BLUR_SET: SampleRequest[] = Object.entries(PANELS).flatMap(([name, panel]) =>
  [0.3, 0.5, 0.7].flatMap((severity) =>
    [11, 12].map((seed) => ({
      id: `${name}-blur${severity}-${seed}`,
      panel,
      seed: seed * 100 + severity * 10,
      degradations: [{ kind: 'blur' as const, severity }],
    })),
  ),
);

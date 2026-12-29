import type { ReadLabelOptions } from './pipeline';

/**
 * Reading options per OCR engine, shared by the apps and the evals so both measure the same thing.
 * Vision finds rotated and small text itself. Tesseract (the browser-only version) doesn't: turning sideways
 * photos and enlarging small ones took it from 59% to 63% of values on the real photos. Its zoomed tiles are
 * enlarged 1.5× instead of 2×: slightly more values right and 44% fewer tile pixels (docs/decisions.md).
 */
export function readOptionsFor(engine: 'vision' | 'tesseract'): ReadLabelOptions {
  return engine === 'tesseract'
    ? { tryRotations: true, minLongEdge: 1400, tiles: { grid: 3, size: 0.5, zoom: 1.5, maxEdge: 2000 } }
    : {};
}

import { estimateBlurSigma, grayToPixels, resize, richardsonLucy, toGray, unsharpMask, type Gray, type Pixels } from '../image/filters';
import { mergeFieldSets } from '../parse/merge';
import { finalizeFields, readFields, type ParsedFields, type ParseResult } from '../parse/parser';

/** Any OCR engine: takes pixels, returns text. Kept abstract so the browser and Node can plug in their own. */
export type Recognize = (image: Pixels) => Promise<string>;

export interface ReadLabelOptions {
  /**
   * Estimated blur (Gaussian sigma, px) at or above which the image is also OCR'd
   * sharpened. Sharp synthetic panels estimate 0.6-0.8; blurred ones 1.4 and up. Default 1.2.
   */
  blurThreshold?: number;
  /**
   * With fewer nutrient values than this, the panel is probably small in the frame, so the image
   * is also OCR'd as nine overlapping zoomed tiles. Default 6; 0 turns tiling off.
   */
  sparseThreshold?: number;
}

export interface ReadLabelResult extends ParseResult {
  /** Estimated blur of the input, in px. */
  blurSigma: number;
  /** Which versions of the image were OCR'd. */
  passes: ('original' | 'unsharp' | 'deconvolved' | 'deconvolved-2x' | 'tiles')[];
}

/** Fields that count toward "enough was read" (not serving size or count). */
const NUTRIENTS = [
  'calories', 'totalFatG', 'saturatedFatG', 'transFatG', 'cholesterolMg', 'sodiumMg',
  'totalCarbohydrateG', 'dietaryFiberG', 'totalSugarsG', 'addedSugarsG', 'proteinG',
] as const;
/** Tiles are half the image on each side, stepped by a quarter: 3×3 tiles, each overlapping its neighbours by half. */
const TILE_STARTS = [0, 0.25, 0.5];
const TILE_ZOOM = 2;
/** A tile is zoomed less if that would make it bigger than this (px, long edge). */
const TILE_MAX_EDGE = 2400;

/**
 * Deconvolve with this share of the estimated blur. The full estimate over-sharpens and
 * rings; on a heavy-blur tuning set 0.7 read best (43% of fields vs 24% at 1.0, 9% at 1.2).
 */
const DECONVOLUTION_SHARE = 0.7;
const DECONVOLUTION_ITERATIONS = 30;

/**
 * Reads a Nutrition Facts panel from an image. Sharp images get one OCR pass.
 * Blurry ones get three (unsharp-masked; Richardson-Lucy deconvolved at 0.7× the
 * estimated blur; and that deconvolved image upscaled 2×) and the fields are merged
 * by vote. See docs/decisions.md for the measurements.
 */
export async function readLabel(image: Pixels, recognize: Recognize, options: ReadLabelOptions = {}): Promise<ReadLabelResult> {
  const threshold = options.blurThreshold ?? 1.2;
  const gray = toGray(image);
  const sigma = estimateBlurSigma(gray);

  const sparse = options.sparseThreshold ?? 6;

  let fields: ParsedFields;
  let passes: ReadLabelResult['passes'];
  if (sigma < threshold) {
    fields = readFields(await recognize(image));
    passes = ['original'];
  } else {
    ({ fields, passes } = await readBlurry(gray, sigma, recognize));
  }

  const found = NUTRIENTS.filter((f) => fields[f]).length;
  if (found < sparse) {
    fields = fillFromTiles(fields, await readTiles(gray, recognize));
    passes = [...passes, 'tiles'];
  }
  return { ...finalizeFields(fields), blurSigma: sigma, passes };
}

async function readBlurry(gray: Gray, sigma: number, recognize: Recognize): Promise<{ fields: ParsedFields; passes: ReadLabelResult['passes'] }> {
  const deconvolved = richardsonLucy(gray, Math.min(4, sigma * DECONVOLUTION_SHARE), DECONVOLUTION_ITERATIONS);
  const variants = {
    unsharp: unsharpMask(gray, Math.max(0.8, sigma), 2),
    deconvolved,
    'deconvolved-2x': resize(deconvolved, 2),
  };
  const passes = Object.keys(variants) as ReadLabelResult['passes'];
  const fieldSets = [];
  for (const g of Object.values(variants)) fieldSets.push(readFields(await recognize(grayToPixels(g))));
  return { fields: mergeFieldSets(fieldSets), passes };
}

/** OCRs nine overlapping zoomed tiles and merges them by vote among the tiles that read each field. */
async function readTiles(gray: Gray, recognize: Recognize): Promise<ParsedFields> {
  const sets: ParsedFields[] = [];
  for (const y of TILE_STARTS) {
    for (const x of TILE_STARTS) {
      const tile = crop(gray, x, y, 0.5, 0.5);
      const zoom = Math.min(TILE_ZOOM, TILE_MAX_EDGE / Math.max(tile.width, tile.height));
      sets.push(readFields(await recognize(grayToPixels(zoom > 1 ? resize(tile, zoom) : tile))));
    }
  }
  return mergeFieldSets(sets, { support: 'readers', passName: 'zoomed tiles' });
}

/** Keeps every field already read; tiles only fill the gaps. */
function fillFromTiles(fields: ParsedFields, tiles: ParsedFields): ParsedFields {
  const out: ParsedFields = { ...fields };
  for (const [k, f] of Object.entries(tiles) as [keyof ParsedFields, NonNullable<ParsedFields[keyof ParsedFields]>][]) {
    if (out[k]) continue;
    out[k] = { ...f, confidence: f.confidence - 0.05, notes: [...f.notes, 'read from a zoomed tile of the image'] };
  }
  return out;
}

function crop(g: Gray, fx: number, fy: number, fw: number, fh: number): Gray {
  const x0 = Math.round(g.width * fx);
  const y0 = Math.round(g.height * fy);
  const w = Math.round(g.width * fw);
  const h = Math.round(g.height * fh);
  const data = new Float32Array(w * h);
  for (let y = 0; y < h; y++) data.set(g.data.subarray((y0 + y) * g.width + x0, (y0 + y) * g.width + x0 + w), y * w);
  return { width: w, height: h, data };
}

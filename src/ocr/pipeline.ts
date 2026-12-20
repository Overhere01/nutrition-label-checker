import { estimateBlurSigma, grayToPixels, resize, richardsonLucy, rotate90, toGray, unsharpMask, type Gray, type Pixels } from '../image/filters';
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
  /**
   * When too few values are read, also try the photo turned a quarter each way and keep the
   * orientation that reads the most. For engines that don't find rotated text themselves
   * (Tesseract); Vision does. Default false.
   */
  tryRotations?: boolean;
  /**
   * Upscale images whose long edge is under this many px before reading, so small text reaches
   * a size the engine reads well. Default 0 (off).
   */
  minLongEdge?: number;
}

export interface ReadLabelResult extends ParseResult {
  /** Estimated blur of the input, in px. */
  blurSigma: number;
  /** Which versions of the image were OCR'd. */
  passes: ('original' | 'rotated' | 'upscaled' | 'unsharp' | 'deconvolved' | 'deconvolved-2x' | 'tiles')[];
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
  const sparse = options.sparseThreshold ?? 6;
  let gray = toGray(image);
  const sigma = estimateBlurSigma(gray);
  const longEdge = Math.max(gray.width, gray.height);
  const upscale = options.minLongEdge && longEdge < options.minLongEdge ? Math.min(3, options.minLongEdge / longEdge) : 1;
  if (upscale > 1) gray = resize(gray, upscale);
  const count = (f: ParsedFields) => NUTRIENTS.filter((n) => f[n]).length;

  /** One reading of the image as it is: one pass if sharp, three if blurry. */
  const readOnce = async (g: Gray, original: Pixels | null) =>
    sigma < threshold
      ? { fields: readFields(await recognize(original ?? grayToPixels(g))), passes: ['original'] as ReadLabelResult['passes'] }
      : readBlurry(g, sigma * upscale, recognize);

  let { fields, passes } = await readOnce(gray, upscale > 1 ? null : image);
  if (upscale > 1) passes = ['upscaled', ...passes];

  if (options.tryRotations && count(fields) < sparse) {
    // A sideways label reads as noise; a quick plain pass each way shows whether turning helps.
    let best: { gray: Gray; n: number } | null = null;
    for (const clockwise of [true, false]) {
      const turned = rotate90(gray, clockwise);
      const n = count(readFields(await recognize(grayToPixels(turned))));
      if (!best || n > best.n) best = { gray: turned, n };
    }
    if (best && best.n >= count(fields) + 2) {
      gray = best.gray;
      ({ fields, passes } = await readOnce(gray, null));
      passes = [...(upscale > 1 ? ['upscaled' as const] : []), 'rotated', ...passes];
    }
  }

  if (count(fields) < sparse) {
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

import { estimateBlurSigma, grayToPixels, resize, richardsonLucy, rotate90, toGray, unsharpMask, type Gray, type Pixels } from '../image/filters';
import { mergeFieldSets } from '../parse/merge';
import { finalizeFields, readFields, type ParsedFields, type ParseResult } from '../parse/parser';
import { fuzzyFindAll } from '../parse/fuzzy';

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
  /** How the zoomed-tile fallback cuts and enlarges the image. Default: 3×3 tiles of half the image, 2× zoom, 2400 px. */
  tiles?: TileLayout;
}

export interface TileLayout {
  /** Tiles per side. */
  grid: number;
  /** Each tile's width and height, as a share of the image's; tiles are spread evenly so they overlap. */
  size: number;
  /** Enlargement of each tile, capped so its long edge stays at or under maxEdge. */
  zoom: number;
  maxEdge: number;
}

export interface ReadLabelResult extends ParseResult {
  /** Estimated blur of the input, in px. */
  blurSigma: number;
  /** Which versions of the image were OCR'd. */
  passes: ('original' | 'rotated' | 'upscaled' | 'unsharp' | 'deconvolved' | 'deconvolved-2x' | 'tiles')[];
  /** The first reading found an ingredient list and no nutrition panel, so the panel fallbacks were skipped. */
  ingredientsOnly?: boolean;
}

/** Words only a Nutrition Facts panel prints (letters only, lower case). Not "protein" or "sodium": ingredient lists say "whey protein", "sodium citrate". */
const PANEL_WORDS = ['nutritionfacts', 'servingsize', 'servingspercontainer', 'calories', 'totalfat', 'saturatedfat', 'dailyvalue', 'totalcarbohydrate', 'cholesterol', 'dietaryfiber', 'totalsugars', 'addedsugars'];

/**
 * Words common in ingredient lists and absent from Nutrition Facts panels (no nutrients, vitamins or minerals).
 * Three of them, read as whole words, mark the text as an ingredient list even when "Ingredients" was misread.
 */
const INGREDIENT_WORDS = new Set([
  'water', 'flour', 'wheat', 'oil', 'oils', 'salt', 'corn', 'syrup', 'flavor', 'flavors', 'flavour', 'natural', 'citric', 'acid',
  'lecithin', 'starch', 'extract', 'powder', 'color', 'colour', 'vinegar', 'spices', 'spice', 'garlic', 'onion', 'milk', 'cream',
  'cheese', 'butter', 'eggs', 'egg', 'rice', 'soybean', 'soy', 'palm', 'canola', 'sunflower', 'enriched', 'modified', 'gum',
  'xanthan', 'contains', 'organic', 'cocoa', 'chocolate', 'tomato', 'tomatoes', 'juice', 'concentrate', 'yeast', 'dextrose',
  'maltodextrin', 'whey', 'nonfat', 'honey', 'sorbate', 'benzoate', 'emulsifier', 'peanuts', 'almonds', 'sesame', 'oats',
]);

/**
 * True when OCR text reads as an ingredient list with no nutrition panel in it: "Ingredients" (up to 2 misread
 * letters) or three common ingredient words, and none of the panel's own words (up to 1-2 misread letters).
 * Turning and tiling look for a panel that is sideways or small, so they can't help such a photo; on the
 * ingredient photos they were most of the reading time.
 */
export function looksLikeIngredientsOnly(texts: string[]): boolean {
  const text = texts.join(' ').toLowerCase();
  const letters = text.replace(/[^a-z]/g, '');
  if (PANEL_WORDS.some((w) => fuzzyFindAll(letters, w, w.length >= 10 ? 2 : 1).length)) return false;
  if (fuzzyFindAll(letters, 'ingredients', 2).length) return true;
  return new Set((text.match(/[a-z]+/g) ?? []).filter((w) => INGREDIENT_WORDS.has(w))).size >= 3;
}

/** Fields that count toward "enough was read" (not serving size or count). */
const NUTRIENTS = [
  'calories', 'totalFatG', 'saturatedFatG', 'transFatG', 'cholesterolMg', 'sodiumMg',
  'totalCarbohydrateG', 'dietaryFiberG', 'totalSugarsG', 'addedSugarsG', 'proteinG',
] as const;
/** Tiles are half the image on each side, stepped by a quarter: 3×3 tiles, each overlapping its neighbours by half, zoomed 2× up to 2400 px. */
const DEFAULT_TILES: TileLayout = { grid: 3, size: 0.5, zoom: 2, maxEdge: 2400 };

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
  const readOnce = async (g: Gray, original: Pixels | null) => {
    if (sigma >= threshold) return readBlurry(g, sigma * upscale, recognize, looksLikeIngredientsOnly);
    const text = await recognize(original ?? grayToPixels(g));
    return { fields: readFields(text), passes: ['original'] as ReadLabelResult['passes'], texts: [text] };
  };

  let { fields, passes, texts } = await readOnce(gray, upscale > 1 ? null : image);
  if (upscale > 1) passes = ['upscaled', ...passes];
  if (count(fields) < 2 && looksLikeIngredientsOnly(texts)) {
    return { ...finalizeFields(fields), blurSigma: sigma, passes, ingredientsOnly: true };
  }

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
    fields = fillFromTiles(fields, await readTiles(gray, recognize, options.tiles ?? DEFAULT_TILES));
    passes = [...passes, 'tiles'];
  }
  return { ...finalizeFields(fields), blurSigma: sigma, passes };
}

/**
 * The three blurry passes. `stopAfterFirst` sees the first pass's text: when it says the photo is not a panel
 * (an ingredient list), the two deconvolved passes, the slowest of all, are skipped.
 */
async function readBlurry(
  gray: Gray,
  sigma: number,
  recognize: Recognize,
  stopAfterFirst: (texts: string[]) => boolean = () => false,
): Promise<{ fields: ParsedFields; passes: ReadLabelResult['passes']; texts: string[] }> {
  const first = await recognize(grayToPixels(unsharpMask(gray, Math.max(0.8, sigma), 2)));
  const firstFields = readFields(first);
  if (NUTRIENTS.filter((n) => firstFields[n]).length < 2 && stopAfterFirst([first])) {
    return { fields: firstFields, passes: ['unsharp'], texts: [first] };
  }
  const deconvolved = richardsonLucy(gray, Math.min(4, sigma * DECONVOLUTION_SHARE), DECONVOLUTION_ITERATIONS);
  const fieldSets = [firstFields];
  const texts = [first];
  for (const g of [deconvolved, resize(deconvolved, 2)]) {
    const text = await recognize(grayToPixels(g));
    texts.push(text);
    fieldSets.push(readFields(text));
  }
  return { fields: mergeFieldSets(fieldSets), passes: ['unsharp', 'deconvolved', 'deconvolved-2x'], texts };
}

/** OCRs nine overlapping zoomed tiles and merges them by vote among the tiles that read each field. */
async function readTiles(gray: Gray, recognize: Recognize, layout: TileLayout): Promise<ParsedFields> {
  const sets: ParsedFields[] = [];
  const starts = Array.from({ length: layout.grid }, (_, i) => (layout.grid === 1 ? 0 : (i * (1 - layout.size)) / (layout.grid - 1)));
  for (const y of starts) {
    for (const x of starts) {
      const tile = crop(gray, x, y, layout.size, layout.size);
      const zoom = Math.min(layout.zoom, layout.maxEdge / Math.max(tile.width, tile.height));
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

import { describe, expect, it } from 'vitest';
import { gaussianBlurGray, grayToPixels, type Gray, type Pixels } from '../image/filters';
import { looksLikeIngredientsOnly, readLabel } from './pipeline';

function sharpImage(): Gray {
  const width = 200;
  const height = 60;
  const data = new Float32Array(width * height).fill(255);
  for (let y = 10; y < 50; y++) for (let x = 10; x < 190; x++) if (Math.floor(x / 5) % 3 === 0) data[y * width + x] = 0;
  return { width, height, data };
}

/** A fake OCR engine that returns queued texts and counts calls. */
function fakeOcr(texts: string[]) {
  const seen: Pixels[] = [];
  return {
    seen,
    recognize: async (image: Pixels) => {
      seen.push(image);
      return texts[Math.min(seen.length - 1, texts.length - 1)]!;
    },
  };
}

describe('readLabel', () => {
  it('runs one OCR pass on a sharp image', async () => {
    const ocr = fakeOcr(['Calories 230\nProtein 3g']);
    const r = await readLabel(grayToPixels(sharpImage()), ocr.recognize, { sparseThreshold: 0 });
    expect(ocr.seen).toHaveLength(1);
    expect(r.passes).toEqual(['original']);
    expect(r.facts).toEqual({ calories: 230, proteinG: 3 });
  });

  it('runs three passes on a blurry image and merges them by vote', async () => {
    const blurry = grayToPixels(gaussianBlurGray(sharpImage(), 2.5));
    const ocr = fakeOcr(['Calories 230\nProtein 8g', 'Calories 230\nProtein 3g', 'Calories 230\nProtein 3g']);
    const r = await readLabel(blurry, ocr.recognize, { sparseThreshold: 0 });
    expect(ocr.seen).toHaveLength(3);
    expect(r.passes).toEqual(['unsharp', 'deconvolved', 'deconvolved-2x']);
    expect(r.blurSigma).toBeGreaterThan(1.2);
    // The third pass is the deconvolved image at twice the size.
    expect(ocr.seen[2]!.width).toBe(2 * ocr.seen[1]!.width);
    expect(r.facts).toEqual({ calories: 230, proteinG: 3 });
    expect(r.fields.calories!.confidence).toBeGreaterThan(r.fields.proteinG!.confidence);
  });

  it('honours a custom blur threshold', async () => {
    const blurry = grayToPixels(gaussianBlurGray(sharpImage(), 2.5));
    const ocr = fakeOcr(['Protein 3g']);
    const r = await readLabel(blurry, ocr.recognize, { blurThreshold: 10, sparseThreshold: 0 });
    expect(r.passes).toEqual(['original']);
  });

  it('reads zoomed tiles when the first read finds few values, and only fills gaps', async () => {
    const panel = 'Calories 230\nTotal Fat 8g 10%\nSodium 160mg 7%\nTotal Carbohydrate 37g 13%\nProtein 3g';
    // Whole image: two values, one of them (protein) different from the tiles. Tiles: 4 see the panel.
    const ocr = fakeOcr(['Calories 230\nProtein 4g', panel, panel, '', panel, panel, '', '', '', '']);
    const r = await readLabel(grayToPixels(sharpImage()), ocr.recognize);
    expect(ocr.seen).toHaveLength(10);
    expect(r.passes).toEqual(['original', 'tiles']);
    // Tiles are half the image, zoomed 2x.
    expect(ocr.seen[1]!.width).toBe(ocr.seen[0]!.width);
    expect(r.facts).toEqual({ calories: 230, proteinG: 4, totalFatG: 8, sodiumMg: 160, totalCarbohydrateG: 37 });
    expect(r.fields.sodiumMg!.notes.join()).toMatch(/4 of 4 zoomed tiles.*zoomed tile/);
    expect(r.fields.sodiumMg!.confidence).toBeGreaterThan(0.8);
  });

  it('skips tiles when the first read found enough', async () => {
    const ocr = fakeOcr(['Calories 230\nTotal Fat 8g 10%\nSodium 160mg 7%\nTotal Carbohydrate 37g 13%\nDietary Fiber 4g 14%\nProtein 3g']);
    const r = await readLabel(grayToPixels(sharpImage()), ocr.recognize);
    expect(ocr.seen).toHaveLength(1);
    expect(r.passes).toEqual(['original']);
  });

  it('turns a sideways photo when that reads clearly more, then reads it turned', async () => {
    const panel = 'Calories 230\nTotal Fat 8g 10%\nSodium 160mg 7%\nTotal Carbohydrate 37g 13%\nDietary Fiber 4g 14%\nProtein 3g';
    // Upright: noise. Clockwise: noise. Counter-clockwise: the panel. Then the full read of the turned photo.
    const ocr = fakeOcr(['Sa ME', '', panel, panel]);
    const r = await readLabel(grayToPixels(sharpImage()), ocr.recognize, { tryRotations: true });
    expect(r.passes).toEqual(['rotated', 'original']);
    expect(ocr.seen.map((p) => [p.width, p.height])).toEqual([[200, 60], [60, 200], [60, 200], [60, 200]]);
    expect(r.facts.calories).toBe(230);
  });

  it('keeps the upright photo when turning reads no better', async () => {
    const ocr = fakeOcr(['Calories 230', 'Protein 3g', '', '']);
    const r = await readLabel(grayToPixels(sharpImage()), ocr.recognize, { tryRotations: true, sparseThreshold: 6 });
    expect(r.passes[0]).toBe('original');
    expect(r.passes).not.toContain('rotated');
  });

  it('enlarges a small photo before reading', async () => {
    const ocr = fakeOcr(['Calories 230']);
    const r = await readLabel(grayToPixels(sharpImage()), ocr.recognize, { minLongEdge: 500, sparseThreshold: 0 });
    expect(r.passes).toEqual(['upscaled', 'original']);
    expect(ocr.seen[0]!.width).toBe(500);
  });
});

describe('ingredient photos', () => {
  it('recognises an ingredient list with no nutrition panel', () => {
    expect(looksLikeIngredientsOnly(['INGREDIENTS: SUGAR, COCOA BUTTER, MILK'])).toBe(true);
    expect(looksLikeIngredientsOnly(['___REDIENTS Coconut Milk 63.9%, water, salt, garlic'])).toBe(true);
    expect(looksLikeIngredientsOnly(['TOMATO PUREE (WATER, TOMATO PASTE), DICED TOMATOES'])).toBe(true);
  });

  it('does not when a panel is in the photo or the text is noise', () => {
    expect(looksLikeIngredientsOnly(['INGREDIENTS: WATER, SALT  Nutrition Facts Serving size 1 cup'])).toBe(false);
    expect(looksLikeIngredientsOnly(['Ingredients: wheat flour. Total Fat 2g'])).toBe(false);
    expect(looksLikeIngredientsOnly(['MEL he es, May tte re io'])).toBe(false);
    expect(looksLikeIngredientsOnly(['Sodium 200mg Protein 3g Iron 2%'])).toBe(false);
  });

  it('stops after one reading of an ingredient photo instead of turning and tiling it', async () => {
    let reads = 0;
    const result = await readLabel(grayToPixels(sharpImage()), async () => (reads++, 'INGREDIENTS: WATER, SUGAR, SALT, CITRIC ACID'), { tryRotations: true });
    expect(result.ingredientsOnly).toBe(true);
    expect(reads).toBe(1);
  });

  it('skips the deconvolved passes of a blurry ingredient photo', async () => {
    const ocr = fakeOcr(['Ingredients: enriched wheat flour, water, salt']);
    const r = await readLabel(grayToPixels(gaussianBlurGray(sharpImage(), 2.5)), ocr.recognize, { tryRotations: true });
    expect(ocr.seen).toHaveLength(1);
    expect(r.passes).toEqual(['unsharp']);
    expect(r.ingredientsOnly).toBe(true);
  });
});

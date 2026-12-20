import { describe, expect, it } from 'vitest';
import { tesseractLines } from './tesseractLines';

const line = (text: string, y: number, words: number[]) => ({
  text,
  confidence: 90,
  bbox: { x0: 10, y0: y, x1: 190, y1: y + 20 },
  words: words.map((confidence) => ({ confidence })),
});

describe('tesseractLines', () => {
  it('gives lines top to bottom, with the lowest word confidence and fractional bounds', () => {
    const page = { blocks: [{ paragraphs: [{ lines: [line('CONTAINS: MILK\n', 300, [95, 40]), line('INGREDIENTS: WHEY', 100, [90, 80])] }] }] };
    expect(tesseractLines(page, 200, 400)).toEqual([
      { text: 'INGREDIENTS: WHEY', confidence: 0.8, minX: 0.05, minY: 0.25, maxX: 0.95, maxY: 0.3 },
      { text: 'CONTAINS: MILK', confidence: 0.4, minX: 0.05, minY: 0.75, maxX: 0.95, maxY: 0.8 },
    ]);
  });

  it('skips empty lines and copes with no blocks', () => {
    expect(tesseractLines({ blocks: [{ paragraphs: [{ lines: [line('  \n', 0, [])] }] }] }, 100, 100)).toEqual([]);
    expect(tesseractLines({ blocks: null }, 100, 100)).toEqual([]);
  });
});

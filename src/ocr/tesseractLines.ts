import type { TextLine } from '../allergens/check';

/** The parts of a tesseract.js result (recognize with `{ blocks: true }`) this needs. */
interface Box { x0: number; y0: number; x1: number; y1: number }
interface TesseractPage {
  blocks: { paragraphs: { lines: { text: string; confidence: number; bbox: Box; words: { confidence: number }[] }[] }[] }[] | null;
}

/**
 * Tesseract's lines in the shape the allergen check takes from Apple Vision: text, lowest word confidence
 * (0..1) and bounds as fractions of the image, origin top-left, sorted top to bottom.
 */
export function tesseractLines(page: TesseractPage, width: number, height: number): TextLine[] {
  const lines: TextLine[] = [];
  for (const block of page.blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        const text = line.text.replace(/\s+/g, ' ').trim();
        if (!text) continue;
        const lowest = line.words.length ? Math.min(...line.words.map((w) => w.confidence)) : line.confidence;
        lines.push({
          text,
          confidence: Math.max(0, Math.min(1, lowest / 100)),
          minX: line.bbox.x0 / width,
          minY: line.bbox.y0 / height,
          maxX: line.bbox.x1 / width,
          maxY: line.bbox.y1 / height,
        });
      }
    }
  }
  return lines.sort((a, b) => (a.minY + a.maxY) - (b.minY + b.maxY));
}

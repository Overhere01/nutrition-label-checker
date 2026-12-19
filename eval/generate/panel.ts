import { createCanvas, type Canvas, type SKRSContext2D } from '@napi-rs/canvas';
import type { NutritionFacts } from '../../src/rules/types';

/** What to print on a panel. Values are per serving, already rounded the way a label prints them. */
export type PanelSpec = { [K in keyof NutritionFacts]-?: number } & {
  /** Household measure printed before the grams, e.g. "2/3 cup". */
  servingSizeText: string;
  /** Optional micronutrient lines, printed below the main block. */
  micronutrients?: { name: string; amount: string; percentDailyValue: number }[];
};

/** FDA Daily Values (2016 rule) used to print %DV. */
export const DAILY_VALUES = {
  totalFatG: 78,
  saturatedFatG: 20,
  cholesterolMg: 300,
  sodiumMg: 2300,
  totalCarbohydrateG: 275,
  dietaryFiberG: 28,
  addedSugarsG: 50,
} as const;

export function percentDailyValue(field: keyof typeof DAILY_VALUES, value: number): number {
  return Math.round((value / DAILY_VALUES[field]) * 100);
}

const FONT = 'Helvetica, Arial, sans-serif';
const BASE_WIDTH = 300;

/**
 * Draws a US 2016-format Nutrition Facts panel (the vertical "standard" layout)
 * on a white background. `scale` multiplies the 300 px base width.
 */
export function renderPanel(spec: PanelSpec, scale = 2): Canvas {
  // Lay out once on a tall scratch canvas to measure the height, then draw for real.
  const height = drawPanel(createCanvas(BASE_WIDTH * scale, 2000 * scale).getContext('2d'), spec, scale);
  const canvas = createCanvas(BASE_WIDTH * scale, Math.ceil(height));
  drawPanel(canvas.getContext('2d'), spec, scale);
  return canvas;
}

function drawPanel(ctx: SKRSContext2D, spec: PanelSpec, s: number): number {
  const W = BASE_WIDTH * s;
  const pad = 6 * s;
  const left = pad + 4 * s;
  const right = W - pad - 4 * s;
  let y = pad + 4 * s;

  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, ctx.canvas.height);
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'alphabetic';

  const font = (weight: string, size: number) => {
    ctx.font = `${weight} ${size * s}px ${FONT}`;
  };
  const bar = (thickness: number) => {
    ctx.fillRect(left, y, right - left, thickness * s);
    y += thickness * s;
  };
  const textRow = (size: number, gapAbove: number) => {
    y += (size + gapAbove) * s;
    return y;
  };

  font('900', 30);
  const titleY = textRow(30, 0);
  ctx.fillText('Nutrition Facts', left, titleY, right - left);
  y += 3 * s;
  bar(1);

  font('400', 10);
  const servings = spec.servingsPerContainer === 1 ? 'serving' : 'servings';
  ctx.fillText(`${fmtCount(spec.servingsPerContainer)} ${servings} per container`, left, textRow(10, 3));
  font('700', 12);
  const sy = textRow(12, 3);
  ctx.fillText('Serving size', left, sy);
  ctx.textAlign = 'right';
  ctx.fillText(`${spec.servingSizeText} (${fmtNum(spec.servingSizeGrams)}g)`, right, sy);
  ctx.textAlign = 'left';
  y += 4 * s;
  bar(9);

  font('700', 8);
  ctx.fillText('Amount per serving', left, textRow(8, 3));
  font('900', 22);
  const cy = textRow(20, 1);
  ctx.fillText('Calories', left, cy);
  font('900', 30);
  ctx.textAlign = 'right';
  ctx.fillText(fmtNum(spec.calories), right, cy + 2 * s);
  ctx.textAlign = 'left';
  y += 5 * s;
  bar(5);

  font('700', 9);
  ctx.textAlign = 'right';
  ctx.fillText('% Daily Value*', right, textRow(9, 3));
  ctx.textAlign = 'left';
  y += 3 * s;

  type Row = { label: string; bold: boolean; indent: number; amount: string; dv: number | null; prefix?: string };
  const rows: Row[] = [
    { label: 'Total Fat', bold: true, indent: 0, amount: fatG(spec.totalFatG), dv: percentDailyValue('totalFatG', spec.totalFatG) },
    { label: 'Saturated Fat', bold: false, indent: 1, amount: fatG(spec.saturatedFatG), dv: percentDailyValue('saturatedFatG', spec.saturatedFatG) },
    { label: 'Trans Fat', bold: false, indent: 1, amount: fatG(spec.transFatG), dv: null },
    { label: 'Cholesterol', bold: true, indent: 0, amount: mg(spec.cholesterolMg), dv: percentDailyValue('cholesterolMg', spec.cholesterolMg) },
    { label: 'Sodium', bold: true, indent: 0, amount: mg(spec.sodiumMg), dv: percentDailyValue('sodiumMg', spec.sodiumMg) },
    { label: 'Total Carbohydrate', bold: true, indent: 0, amount: g(spec.totalCarbohydrateG), dv: percentDailyValue('totalCarbohydrateG', spec.totalCarbohydrateG) },
    { label: 'Dietary Fiber', bold: false, indent: 1, amount: g(spec.dietaryFiberG), dv: percentDailyValue('dietaryFiberG', spec.dietaryFiberG) },
    { label: 'Total Sugars', bold: false, indent: 1, amount: g(spec.totalSugarsG), dv: null },
    { label: 'Added Sugars', bold: false, indent: 2, amount: g(spec.addedSugarsG), dv: percentDailyValue('addedSugarsG', spec.addedSugarsG), prefix: 'Includes' },
    { label: 'Protein', bold: true, indent: 0, amount: g(spec.proteinG), dv: null },
  ];

  for (const [i, row] of rows.entries()) {
    const ry = textRow(10, 4);
    let x = left + row.indent * 10 * s;
    if (row.prefix) {
      // "Includes 10g Added Sugars": amount sits before the label.
      font('400', 10);
      const text = `${row.prefix} ${row.amount} ${row.label}`;
      ctx.fillText(text, x, ry);
    } else {
      font(row.bold ? '700' : '400', 10);
      ctx.fillText(row.label, x, ry);
      x += ctx.measureText(row.label).width + 3 * s;
      font('400', 10);
      ctx.fillText(row.amount, x, ry);
    }
    if (row.dv !== null) {
      font('700', 10);
      ctx.textAlign = 'right';
      ctx.fillText(`${row.dv}%`, right, ry);
      ctx.textAlign = 'left';
    }
    y += 3 * s;
    const last = i === rows.length - 1;
    if (last) {
      bar(9);
    } else {
      // Hairlines start under the indent for sub-rows, as on real panels.
      const next = rows[i + 1]!;
      const lineLeft = left + (next.indent > 0 ? next.indent * 10 * s : 0);
      ctx.fillRect(lineLeft, y, right - lineLeft, 0.5 * s);
      y += 0.5 * s;
    }
  }

  const micros = spec.micronutrients ?? [];
  for (const [i, m] of micros.entries()) {
    const ry = textRow(10, 4);
    font('400', 10);
    ctx.fillText(`${m.name} ${m.amount}`, left, ry);
    ctx.textAlign = 'right';
    ctx.fillText(`${m.percentDailyValue}%`, right, ry);
    ctx.textAlign = 'left';
    y += 3 * s;
    if (i < micros.length - 1) {
      ctx.fillRect(left, y, right - left, 0.5 * s);
      y += 0.5 * s;
    }
  }
  if (micros.length) bar(5);

  font('400', 7);
  const footnote =
    '* The % Daily Value (DV) tells you how much a nutrient in a serving of food contributes to a daily diet. 2,000 calories a day is used for general nutrition advice.';
  for (const line of wrap(ctx, footnote, right - left - 6 * s)) {
    ctx.fillText(line, left + 6 * s, textRow(7, 2));
  }
  y += 6 * s;

  // Outer border.
  ctx.lineWidth = 1.5 * s;
  ctx.strokeRect(pad, pad, W - 2 * pad, y - pad);
  return y + pad;
}

function wrap(ctx: SKRSContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const trial = line ? `${line} ${word}` : word;
    if (ctx.measureText(trial).width > width && line) {
      lines.push(line);
      line = word;
    } else {
      line = trial;
    }
  }
  if (line) lines.push(line);
  return lines;
}

const fmtNum = (n: number) => String(n);
const fmtCount = (n: number) => (Number.isInteger(n) ? String(n) : `About ${Math.round(n)}`);
/** Fat prints in 0.5 g steps; carbohydrate, fiber, sugars and protein print "Less than 1g" below 1 g. */
const fatG = (n: number) => `${fmtNum(n)}g`;
const g = (n: number) => (n > 0 && n < 1 ? 'Less than 1g' : `${fmtNum(n)}g`);
const mg = (n: number) => `${fmtNum(n)}mg`;

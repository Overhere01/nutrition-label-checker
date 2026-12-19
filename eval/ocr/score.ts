import type { ParseResult } from '../../src/parse';
import type { NutrientField, NutritionFacts } from '../../src/rules/types';

export type FieldStatus = 'correct' | 'wrong' | 'missing';

export interface FieldScore {
  field: NutrientField;
  expected: number;
  got: number | null;
  confidence: number | null;
  status: FieldStatus;
}

export interface SampleScore {
  fields: FieldScore[];
  correct: number;
  wrong: number;
  missing: number;
  total: number;
}

/** Compares parsed values with the ground truth, field by field. A value is correct only if it matches exactly. */
export function scoreSample(truth: NutritionFacts, parsed: ParseResult): SampleScore {
  const fields: FieldScore[] = [];
  for (const [field, expected] of Object.entries(truth) as [NutrientField, number | undefined][]) {
    if (expected === undefined) continue;
    const p = parsed.fields[field];
    const status: FieldStatus = !p ? 'missing' : Math.abs(p.value - expected) < 1e-9 ? 'correct' : 'wrong';
    fields.push({ field, expected, got: p?.value ?? null, confidence: p?.confidence ?? null, status });
  }
  const count = (s: FieldStatus) => fields.filter((f) => f.status === s).length;
  return { fields, correct: count('correct'), wrong: count('wrong'), missing: count('missing'), total: fields.length };
}

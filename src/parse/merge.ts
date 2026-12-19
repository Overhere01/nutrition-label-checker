import type { NutrientField } from '../rules/types';
import type { ParsedField, ParsedFields } from './parser';

/**
 * Combines fields read from several OCR passes of the same image (for example the
 * original and two sharpened versions). For each field the value most passes agree
 * on wins; ties go to the most confident reading. Confidence then reflects agreement:
 * a value only one pass of three saw is scaled down, and any disagreement costs more.
 *
 * Run finalizeFields on the result for the sanity checks.
 */
export interface MergeOptions {
  /**
   * 'passes' (default): support is the share of all passes that agree, so a pass that read nothing
   * counts against a value. 'readers': the share of passes that read the field at all; for crops
   * of one image, where most crops don't contain a given line.
   */
  support?: 'passes' | 'readers';
  /** What to call a pass in notes. Default "OCR passes". */
  passName?: string;
}

export function mergeFieldSets(passes: ParsedFields[], options: MergeOptions = {}): ParsedFields {
  if (passes.length === 0) return {};
  if (passes.length === 1) return passes[0]!;
  const merged: ParsedFields = {};
  const fields = new Set(passes.flatMap((p) => Object.keys(p) as NutrientField[]));
  for (const field of fields) {
    const reads = passes.map((p) => p[field]).filter((r): r is ParsedField => r !== undefined);
    const groups = new Map<number, ParsedField[]>();
    for (const r of reads) groups.set(r.value, [...(groups.get(r.value) ?? []), r]);
    const ranked = [...groups.values()].sort(
      (a, b) => b.length - a.length || maxConfidence(b) - maxConfidence(a),
    );
    const agree = ranked[0]!;
    const best = agree.reduce((x, y) => (y.confidence > x.confidence ? y : x));
    const total = options.support === 'readers' ? reads.length : passes.length;
    const support = agree.length / total;
    const disagreement = ranked.length > 1;
    const notes = [...best.notes, `${agree.length} of ${total} ${options.passName ?? 'OCR passes'} read ${best.value}`];
    if (disagreement) {
      const others = ranked.slice(1).map((g) => `${g[0]!.value} (${g.length})`).join(', ');
      notes.push(`other passes read ${others}`);
    }
    merged[field] = {
      ...best,
      confidence: best.confidence * (0.55 + 0.45 * support) - (disagreement ? 0.1 : 0),
      notes,
    };
  }
  return merged;
}

function maxConfidence(reads: ParsedField[]): number {
  return Math.max(...reads.map((r) => r.confidence));
}

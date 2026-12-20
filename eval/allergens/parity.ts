/**
 * Checks that the TypeScript matcher (src/allergens/matcher.ts) gives the same output as the reference
 * matcher.py on every product in the Food Allergen Scanner's text test set, as that project's
 * check_swift_parity.py does for its Swift port. Needs a checkout of that project and python3.
 *
 *   npx tsx eval/allergens/parity.ts ~/path/to/food-allergen-scanner
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Matcher, type Dictionary } from '../../src/allergens/matcher';

const root = resolve(process.argv[2] ?? '');
const data = join(root, 'allergen-data');
const ours = JSON.parse(readFileSync(join(process.cwd(), 'src', 'allergens', 'allergen_synonyms.json'), 'utf8')) as Dictionary;
const theirs = readFileSync(join(data, 'allergen_synonyms.json'), 'utf8');
if (JSON.stringify(ours) !== JSON.stringify(JSON.parse(theirs))) {
  console.error('src/allergens/allergen_synonyms.json differs from the allergen project\'s copy: copy it over first.');
  process.exit(1);
}
const rows = readFileSync(join(data, 'test_set.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { code: string; ingredients_text?: string });
// Plus every text in the hand-written checks (test_matcher.py), which cover cases the products don't.
const checks = [...readFileSync(join(data, 'scripts', 'test_matcher.py'), 'utf8').matchAll(/flagged\(("(?:[^"\\]|\\.)*")\)/g)]
  .map((m, i) => ({ code: `test_matcher.py #${i + 1}`, ingredients_text: JSON.parse(m[1]!) as string }));
rows.push(...checks);
console.log(`${checks.length} texts from test_matcher.py`);

// matcher.py on every product, one JSON line each (run with -I so nothing from the working directory loads).
const python = `
import json, sys
sys.path.insert(0, sys.argv[1]); from matcher import Matcher
m = Matcher(sys.argv[2])
for line in sys.stdin:
    p = m.match(json.loads(line))
    print(json.dumps({"contains": p["contains"], "may_contain": p["may_contain"], "amber": [[t, list(f)] for t, f in p["amber"]]}))
`;
const input = rows.map((r) => JSON.stringify(r.ingredients_text ?? '')).join('\n') + '\n';
const reference = execFileSync('python3', ['-I', '-c', python, join(data, 'scripts'), join(data, 'allergen_synonyms.json')], { input, maxBuffer: 1 << 28 })
  .toString().trim().split('\n');

const matcher = new Matcher(ours);
const canon = (v: unknown) => JSON.stringify(v, (_k, x: unknown) =>
  x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x);
const diffs: string[] = [];
rows.forEach((r, i) => {
  const ts = canon(matcher.match(r.ingredients_text ?? ''));
  const py = canon(JSON.parse(reference[i]!));
  if (ts !== py) diffs.push(`${r.code}\n  python: ${py}\n  ts:     ${ts}`);
});
console.log(`${rows.length - diffs.length}/${rows.length} products match`);
for (const d of diffs.slice(0, 10)) console.log(d);
process.exit(diffs.length ? 1 : 0);

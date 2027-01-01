/**
 * Allergen checking: a checklist of the nine FDA major allergens, kept on this device, and the result for the
 * ingredient list in the photo. The Mac version reads it with Apple Vision; the browser-only version with
 * Tesseract (`weakReader`), which found 77% of allergens on real ingredient photos against Vision's 92%, so
 * there the page says so and never reports "none found" without a warning (docs/decisions.md).
 *
 * A reading aid, like the Food Allergen Scanner it comes from: there is no "safe" result.
 */
import { Fragment, type ReactNode } from 'react';
import { ALLERGENS, checkReadings, LOW_CONFIDENCE, type AllergenKey, type AllergenResult, type PartReading, type ReadingWarning, type TextLine } from '../allergens/check';

/** What the browser-only version says about its reader, measured on 34 real ingredient photos. */
const WEAK_READER =
  'This in-browser reader misses words: in tests it found about 3 in 4 of the allergens on real ingredient photos ' +
  '(the Mac version finds over 9 in 10). Use it to spot allergens, not to rule them out.';

export function AllergenChoices({ chosen, onChange, weakReader = false }: { chosen: AllergenKey[]; onChange: (keys: AllergenKey[]) => void; weakReader?: boolean }) {
  const toggle = (key: AllergenKey, on: boolean) =>
    onChange(ALLERGENS.map((a) => a.key).filter((k) => (k === key ? on : chosen.includes(k))));
  return (
    <div className="card">
      <h2>Your allergens</h2>
      <p className="help">
        Each photo's ingredient list is checked for these, including other names for them ("whey" means milk). Your
        choice stays on this device.
      </p>
      {weakReader && <p className="help">{WEAK_READER}</p>}
      <p className="help">
        <strong>{NOT_A_DOCTOR}</strong>
      </p>
      <div className="allergen-choices">
        {ALLERGENS.map((a) => (
          <label key={a.key} className="allergen-choice">
            <input type="checkbox" checked={chosen.includes(a.key)} onChange={(e) => toggle(a.key, e.target.checked)} />
            <span>
              {a.name}
              <span className="help">{a.examples}</span>
            </span>
          </label>
        ))}
      </div>
      <p className="help">
        Allergen list contains data from <a href="https://world.openfoodfacts.org" target="_blank" rel="noreferrer">Open Food Facts</a>, available under
        the <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer">Open Database License</a>.
      </p>
      <Findings />
    </div>
  );
}

/** Not medical advice: said with the choices and under every result. */
const NOT_A_DOCTOR =
  'This doesn\u2019t replace advice from your doctor or allergist. If you have a food allergy, follow their advice, ' +
  'read every label yourself, and don\u2019t rely on this app to decide what is safe to eat.';

/** Everything the tests found (docs/decisions.md), so people can judge it for themselves. */
function Findings() {
  return (
    <details className="findings-details">
      <summary>How well allergen checking works (test results)</summary>
      <p>
        Tested on 55 real ingredient-list photos from Open Food Facts, holding 173 allergens in all (by each
        product&rsquo;s typed ingredient list). A small test: real results will vary.
      </p>
      <ul>
        <li>
          <strong>Mac version (Apple Vision):</strong> found 158 of the 173 allergens (91%).
        </li>
        <li>
          <strong>Browser version (Tesseract):</strong> found 133 of the 173 (77%), about 3 in 4. It reads the whole
          photo and then each half on its own, which raised this from 114 (66%). That change was tuned on 34 of the
          photos and then checked on the other 21, where it raised 56 of 85 to 66.
        </li>
        <li>
          Neither version said &ldquo;none found&rdquo; for an allergen that was there: each miss came with &ldquo;check
          carefully&rdquo; or &ldquo;no ingredient list found&rdquo;. That is a result of 55 photos, not a promise.
        </li>
        <li>
          The browser version rarely says &ldquo;none found&rdquo; even when an allergen is absent (6 of 322 checks,
          against 89 for the Mac version), so it can point out allergens but can&rsquo;t rule them out.
        </li>
        <li>
          Why the browser version still misses allergens (40 misses): on 9 photos it couldn&rsquo;t read the list at
          all, even half by half (23 misses); curved, shiny or busy packaging is the usual cause. On 5 it read the list
          but garbled a word or dropped a line (7). On 5 the Mac version missed them too (10): text too small or
          blurry, or the list on the package differed from the typed one.
        </li>
        <li>
          False alarms: an allergen reported that the typed list doesn&rsquo;t have, in 31 of 322 checks in the browser
          version and 35 in the Mac version. Often it is really there (a &ldquo;may contain&rdquo; line the typed list
          left out); sometimes it is a &ldquo;free from&rdquo; statement or a misread.
        </li>
        <li>Sideways ingredient photos are not turned yet: hold the phone so the text is upright.</li>
        <li>
          Labels change, and words such as &ldquo;natural flavors&rdquo; or &ldquo;spices&rdquo; can hide allergens that
          no reader can see.
        </li>
      </ul>
      <p>
        For the best reading: fill the frame with the ingredient list, flat and upright, in even light without glare.
      </p>
    </details>
  );
}

const WARNING_TEXT = (w: ReadingWarning) =>
  w.kind === 'no-text'
    ? 'No text was found in the photo.'
    : w.kind === 'cut-off'
      ? 'Text touches the edge of the photo, so part of the list may be cut off.'
      : w.lines === 1
        ? '1 line of the ingredient list was hard to read.'
        : `${w.lines} lines of the ingredient list were hard to read.`;

const READ_THE_LABEL = 'Always read the full label yourself. This is a reading aid, not medical advice.';

export function AllergenResultCard({
  lines,
  parts = [],
  chosen,
  weakReader = false,
}: {
  lines: TextLine[] | undefined;
  parts?: PartReading[];
  chosen: AllergenKey[];
  weakReader?: boolean;
}) {
  if (!chosen.length) {
    return (
      <article className="verdict tone-neutral allergen-result">
        <h3>Allergens</h3>
        <p className="headline">Choose your allergens to check this photo's ingredient list.</p>
      </article>
    );
  }
  if (!lines) {
    return (
      <article className="verdict tone-neutral allergen-result">
        <h3>Allergens</h3>
        <p className="headline">
          {weakReader
            ? 'Not checked: your allergens were chosen after this photo was read. Choose the photo again to check it.'
            : 'Not checked: allergen checking needs Apple Vision on a Mac.'}
        </p>
      </article>
    );
  }
  const result = checkReadings(lines, parts, chosen);
  const red = result.findings.filter((f) => f.level === 'red');
  const amber = result.findings.filter((f) => f.level === 'amber');
  const { tone, icon, headline } = {
    contains: { tone: 'bad', icon: '✗', headline: `Contains ${list(red.map((f) => f.name))}` },
    check: { tone: 'warn', icon: '!', headline: amber.length ? `Check carefully: ${list(amber.map((f) => f.name))}` : 'Check carefully' },
    'none-found': weakReader
      ? { tone: 'warn', icon: '!', headline: 'None of your allergens found, but this reader often misses words' }
      : { tone: 'neutral', icon: '•', headline: 'None of your allergens found in the text scanned' },
    'no-list': { tone: 'neutral', icon: '•', headline: 'No ingredient list found in this photo' },
  }[result.state];

  return (
    <article className={`verdict tone-${tone} allergen-result`} aria-live="polite">
      <h3>Allergens</h3>
      <p className="headline">
        <span className="icon" aria-hidden="true">
          {icon}
        </span>
        {headline}
      </p>
      {result.findings.length > 0 && (
        <ul className="findings">
          {result.findings.map((f) => (
            <li key={f.key}>
              <strong className={f.level === 'red' ? 'bad-text' : 'warn-text'}>{f.level === 'red' ? f.name : f.precautionaryOnly ? `May contain ${f.name.toLowerCase()}` : `${f.name}, check carefully`}:</strong>{' '}
              {f.terms.map((t) => `\u201c${t}\u201d`).join(', ')}
              {f.misreadOf.length > 0
                ? ` (may be ${f.misreadOf.map((w) => `\u201c${w}\u201d`).join(' or ')} misread: check the label)`
                : f.onlyOutside
                  ? ' (found outside the ingredient list: a claim, a badge, or list text read out of order)'
                  : f.precautionaryOnly
                    ? ' (in a \u201cmay contain\u201d, shared-equipment or facility statement)'
                    : f.level === 'amber' && f.unexplained
                      ? ' (may be a misread, a refined oil, or a claim such as \u201cdairy-free\u201d or \u201cfree from\u201d)'
                      : null}
              {f.notes.map((n) => (
                <span key={n} className="help">
                  {n}
                </span>
              ))}
            </li>
          ))}
        </ul>
      )}
      {result.warnings.length > 0 && (
        <ul className="warnings">
          {result.warnings.map((w) => (
            <li key={w.kind}>{WARNING_TEXT(w)} Retake the photo closer, in good light.</li>
          ))}
        </ul>
      )}
      <p className="detail">
        {result.state === 'no-list'
          ? 'Take a photo of the ingredient list (it starts with \u201cIngredients\u201d) to check it for your allergens.'
          : result.state === 'none-found'
            ? 'That doesn\u2019t make it safe: labels change, and ingredients such as \u201cnatural flavors\u201d can hide allergens.'
            : null}{' '}
        {READ_THE_LABEL}
      </p>
      {weakReader && <p className="help">{WEAK_READER}</p>}
      <p className="help">
        <strong>{NOT_A_DOCTOR}</strong>
      </p>
      {lines.length > 0 && <TextRead lines={lines} parts={parts} result={result} />}
    </article>
  );
}

/** What was read, with the checked lines in full and matched words marked, so the reading can be checked. */
function TextRead({ lines, parts, result }: { lines: TextLine[]; parts: PartReading[]; result: AllergenResult }) {
  const checked = new Set(result.checked);
  const terms = result.findings.flatMap((f) => f.terms.map((t) => ({ t, red: !f.amberTerms.includes(t) })));
  return (
    <details className="text-read">
      <summary>Text the app read{result.foundHeading ? ' (the ingredient list is in black)' : ''}</summary>
      {parts.length > 0 && <p className="help">Whole photo:</p>}
      <ol>
        {lines.map((l, i) => (
          <li key={i} className={`${checked.has(i) ? '' : 'skipped'} ${l.confidence <= LOW_CONFIDENCE ? 'hard' : ''}`}>
            {highlight(l.text, terms)}
          </li>
        ))}
      </ol>
      {parts.map((p) => (
        <Fragment key={p.label}>
          <p className="help">{p.label}, read on its own:</p>
          <ol>
            {p.lines.map((l, i) => (
              <li key={i} className={l.confidence <= LOW_CONFIDENCE ? 'hard' : ''}>
                {highlight(l.text, terms)}
              </li>
            ))}
          </ol>
        </Fragment>
      ))}
    </details>
  );
}

/** Marks each matched term in a line: words as read, case and punctuation ignored. */
function highlight(text: string, terms: { t: string; red: boolean }[]): ReactNode {
  if (!terms.length) return text;
  const pattern = terms
    .map(({ t }) => t.split(' ').map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^a-z0-9]+'))
    .sort((a, b) => b.length - a.length)
    .join('|');
  const re = new RegExp(`(?<![a-z0-9])(${pattern})(?![a-z0-9])`, 'gi');
  const parts = text.split(re);
  return parts.map((p, i) => {
    if (i % 2 === 0) return <Fragment key={i}>{p}</Fragment>;
    const norm = p.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const red = terms.find(({ t }) => t === norm)?.red ?? false;
    return (
      <mark key={i} className={red ? 'mark-red' : 'mark-amber'}>
        {p}
      </mark>
    );
  });
}

const list = (names: string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

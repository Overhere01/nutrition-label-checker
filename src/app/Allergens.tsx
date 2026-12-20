/**
 * Allergen checking for the Mac version: a checklist of the nine FDA major allergens, kept on this device, and
 * the result for the ingredient list in the photo. Loaded only in the Mac build, which reads photos with Apple
 * Vision; the browser-only build leaves it out (its reader isn't accurate enough for allergens yet).
 *
 * A reading aid, like the Food Allergen Scanner it comes from: there is no "safe" result.
 */
import { Fragment, type ReactNode } from 'react';
import { ALLERGENS, checkAllergens, LOW_CONFIDENCE, type AllergenKey, type AllergenResult, type ReadingWarning, type TextLine } from '../allergens/check';

export function AllergenChoices({ chosen, onChange }: { chosen: AllergenKey[]; onChange: (keys: AllergenKey[]) => void }) {
  const toggle = (key: AllergenKey, on: boolean) =>
    onChange(ALLERGENS.map((a) => a.key).filter((k) => (k === key ? on : chosen.includes(k))));
  return (
    <div className="card">
      <h2>Your allergens</h2>
      <p className="help">
        Each photo's ingredient list is checked for these, including other names for them ("whey" means milk). Your
        choice stays on this device.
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
    </div>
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

export function AllergenResultCard({ lines, chosen }: { lines: TextLine[] | undefined; chosen: AllergenKey[] }) {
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
        <p className="headline">Not checked: allergen checking needs Apple Vision on a Mac.</p>
      </article>
    );
  }
  const result = checkAllergens(lines, chosen);
  const red = result.findings.filter((f) => f.level === 'red');
  const amber = result.findings.filter((f) => f.level === 'amber');
  const { tone, icon, headline } = {
    contains: { tone: 'bad', icon: '✗', headline: `Contains ${list(red.map((f) => f.name))}` },
    check: { tone: 'warn', icon: '!', headline: amber.length ? `Check carefully: ${list(amber.map((f) => f.name))}` : 'Check carefully' },
    'none-found': { tone: 'neutral', icon: '•', headline: 'None of your allergens found in the text scanned' },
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
              <strong className={f.level === 'red' ? 'bad-text' : 'warn-text'}>{f.level === 'red' ? f.name : `${f.name}, check carefully`}:</strong>{' '}
              {f.terms.map((t) => `\u201c${t}\u201d`).join(', ')}
              {f.onlyOutside
                ? ' (found outside the ingredient list: a claim, a badge, or list text read out of order)'
                : f.precautionaryOnly
                  ? ' (in a \u201cmay contain\u201d or facility statement)'
                  : f.level === 'amber'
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
      {lines.length > 0 && <TextRead lines={lines} result={result} />}
    </article>
  );
}

/** What was read, with the checked lines in full and matched words marked, so the reading can be checked. */
function TextRead({ lines, result }: { lines: TextLine[]; result: AllergenResult }) {
  const checked = new Set(result.checked);
  const terms = result.findings.flatMap((f) => f.terms.map((t) => ({ t, red: !f.amberTerms.includes(t) })));
  return (
    <details className="text-read">
      <summary>Text the app read{result.foundHeading ? ' (the ingredient list is in black)' : ''}</summary>
      <ol>
        {lines.map((l, i) => (
          <li key={i} className={`${checked.has(i) ? '' : 'skipped'} ${l.confidence <= LOW_CONFIDENCE ? 'hard' : ''}`}>
            {highlight(l.text, terms)}
          </li>
        ))}
      </ol>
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

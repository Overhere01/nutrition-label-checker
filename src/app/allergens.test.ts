import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AllergenKey, TextLine } from '../allergens/check';
import { AllergenResultCard } from './Allergens';

const line = (text: string): TextLine => ({ text, confidence: 0.95, minX: 0.1, maxX: 0.9, minY: 0.1, maxY: 0.14 });
/** The findings as the page shows them for an ingredient list. */
const shown = (text: string, ...chosen: AllergenKey[]) =>
  /<ul class="findings">.*?<\/ul>/.exec(renderToStaticMarkup(createElement(AllergenResultCard, { lines: [line(`Ingredients: ${text}.`)], chosen })))![0];
const OTHER_REASON = 'may be a misread, a refined oil';

describe('why a result is amber', () => {
  it('says a food is usually made with the allergen, not that it may be a misread', () => {
    const html = shown('sugar, custard', 'eggs');
    expect(html).toContain('\u201ccustard\u201d is usually made with this allergen, but not always.');
    expect(html).not.toContain(OTHER_REASON);
  });

  it('says where albumin can come from', () => {
    const html = shown('sugar, albumin', 'eggs');
    expect(html).toContain('\u201calbumin\u201d usually comes from eggs, but it can also come from milk or blood.');
    expect(html).not.toContain(OTHER_REASON);
  });

  it('keeps the other reasons for misreads and refined oils, also next to a usual food', () => {
    expect(shown('hheat flour', 'wheat')).toContain(OTHER_REASON);
    expect(shown('arachis oil', 'peanuts')).toContain(OTHER_REASON);
    const both = shown('panko, hheat flour', 'wheat');
    expect(both).toContain(OTHER_REASON);
    expect(both).toContain('\u201cpanko\u201d is usually');
  });

  it('marks the usual food in a red result too', () => {
    const html = shown('custard, whey', 'milk');
    expect(html).toContain('bad-text');
    expect(html).toContain('\u201ccustard\u201d is usually');
    expect(html).not.toContain('\u201cwhey\u201d is usually');
  });
});

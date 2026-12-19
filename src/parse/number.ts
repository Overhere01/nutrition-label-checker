/** Characters OCR commonly prints in place of digits. */
const CONFUSABLE: Record<string, string> = { O: '0', o: '0', I: '1', l: '1', '|': '1', S: '5', B: '8' };

export interface ParsedNumber {
  value: number;
  /** How many characters were swapped from look-alikes (O→0, l→1, S→5...). */
  substitutions: number;
}

/**
 * Parses a numeric token from OCR text. Accepts look-alike letters for digits,
 * "2,000" as thousands, "1,5" as a decimal, and "2/3" as a fraction.
 * Returns null when the token has no digit-like content.
 */
export function parseOcrNumber(token: string): ParsedNumber | null {
  let substitutions = 0;
  let realDigits = 0;
  let cleaned = '';
  for (const ch of token.trim()) {
    if (ch >= '0' && ch <= '9') {
      cleaned += ch;
      realDigits++;
    } else if (ch === '.' || ch === ',' || ch === '/') {
      cleaned += ch;
    } else if (ch in CONFUSABLE) {
      cleaned += CONFUSABLE[ch];
      substitutions++;
    } else if (ch === ' ') {
      continue;
    } else {
      return null;
    }
  }
  // S and B alone are far more likely to be words than 5 and 8.
  if (realDigits === 0 && /[SB]/.test(token)) return null;
  cleaned = cleaned.replace(/^[.,]+|[.,]+$/g, '');
  if (!/[0-9]/.test(cleaned)) return null;

  if (cleaned.includes('/')) {
    const [a, b] = cleaned.split('/');
    const num = Number(a);
    const den = Number(b);
    if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return null;
    return { value: num / den, substitutions };
  }
  // "2,000" / "1,200" → thousands; any other comma → decimal point.
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) cleaned = cleaned.replace(/,/g, '');
  else cleaned = cleaned.replace(',', '.');
  if ((cleaned.match(/\./g) ?? []).length > 1) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? { value, substitutions } : null;
}

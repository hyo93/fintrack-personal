// Integer minor-unit money (AR-1.2). Amounts are parsed from decimal strings and
// rates are applied with BigInt, so no floating-point arithmetic touches money.

export class MoneyError extends Error {}

// "1,234.5" -> 123450 (exponent 2). Returns null for empty/invalid input.
export function parseAmount(input, exponent = 2) {
  const s = String(input ?? '').trim().replace(/[,\s]/g, '').replace(/^(RM|US\$|S\$|\$)/i, '');
  const m = s.match(/^(-)?(\d*)(?:\.(\d*))?$/);
  if (!m || (!m[2] && !m[3])) return null;
  const frac = m[3] || '';
  if (frac.length > exponent) throw new MoneyError(`Use at most ${exponent} decimal places`);
  const minor = BigInt(m[2] || '0') * 10n ** BigInt(exponent) + BigInt(frac.padEnd(exponent, '0') || '0');
  const value = Number(m[1] ? -minor : minor);
  if (!Number.isSafeInteger(value)) throw new MoneyError('Amount is too large');
  return value;
}

// 123450 -> "1234.50" for input fields.
export function toInputString(minor, exponent = 2) {
  if (minor == null) return '';
  const neg = minor < 0;
  const abs = String(Math.abs(minor)).padStart(exponent + 1, '0');
  const int = abs.slice(0, abs.length - exponent);
  const frac = abs.slice(abs.length - exponent);
  return `${neg ? '-' : ''}${int}${exponent ? `.${frac}` : ''}`;
}

// 123450 -> "RM 1,234.50"; negatives use a real minus sign.
export function formatAmount(minor, { exponent = 2, symbol = 'RM', sign = 'auto' } = {}) {
  const neg = minor < 0;
  const [int, frac] = toInputString(Math.abs(minor), exponent).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const body = `${symbol} ${grouped}${frac !== undefined ? `.${frac}` : ''}`;
  if (neg) return `−${body}`;
  if (sign === 'always' && minor > 0) return `+${body}`;
  return body;
}

// Round n/d half-to-even (banker's rounding), BigInt in, BigInt out.
export function divRoundHalfEven(n, d) {
  if (d < 0n) { n = -n; d = -d; }
  const q = n / d;
  const r = n - q * d;
  const twice = 2n * (r < 0n ? -r : r);
  if (twice < d) return q;
  if (twice > d) return q + (n < 0n ? -1n : 1n);
  return q % 2n === 0n ? q : q + (n < 0n ? -1n : 1n);
}

// Multiply minor units by a decimal-string rate, converting between exponents.
// convert(1000, "4.4650", 2, 2) -> 4465 (USD 10.00 -> RM 44.65)
export function convert(minor, rate, fromExponent = 2, toExponent = 2) {
  const m = String(rate).trim().match(/^(\d+)(?:\.(\d+))?$/);
  if (!m) throw new MoneyError(`Invalid rate "${rate}"`);
  const scale = (m[2] || '').length;
  const num = BigInt(m[1] + (m[2] || ''));
  const n = BigInt(minor) * num * 10n ** BigInt(toExponent);
  const d = 10n ** BigInt(scale + fromExponent);
  return Number(divRoundHalfEven(n, d));
}

export const sum = (values) => values.reduce((a, b) => a + b, 0);

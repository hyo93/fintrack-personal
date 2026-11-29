// Fixed-point decimals for quantities and prices (DATABASE_SCHEMA §1: decimal strings, never floats).
import { divRoundHalfEven } from './money.js';

export const QTY_SCALE = 8; // up to 8 dp (crypto)
const TEN = (n) => 10n ** BigInt(n);

export class DecimalError extends Error {}

// "12.5" -> 1250000000n at scale 8. Throws on bad input or too many decimals.
export function parseDecimal(str, scale = QTY_SCALE) {
  const s = String(str ?? '').trim().replace(/,/g, '');
  const m = s.match(/^(\d*)(?:\.(\d*))?$/);
  if (!m || (!m[1] && !m[2])) throw new DecimalError(`“${str}” is not a number`);
  const frac = m[2] || '';
  if (frac.length > scale) throw new DecimalError(`Use at most ${scale} decimal places`);
  return BigInt(m[1] || '0') * TEN(scale) + BigInt(frac.padEnd(scale, '0') || '0');
}

// 1250000000n -> "12.5" (trailing zeros trimmed)
export function formatDecimal(scaled, scale = QTY_SCALE) {
  const neg = scaled < 0n;
  const abs = (neg ? -scaled : scaled).toString().padStart(scale + 1, '0');
  const int = abs.slice(0, -scale) || '0';
  const frac = abs.slice(-scale).replace(/0+$/, '');
  return `${neg ? '-' : ''}${int.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${frac ? `.${frac}` : ''}`;
}

// Value of `qty` units at `price` (decimal string, major units) in minor units of a currency with `exponent`.
export function lineValue(qtyScaled, price, exponent = 2) {
  const p = String(price).trim();
  const [i, f = ''] = p.split('.');
  const priceScaled = BigInt((i || '0') + f);
  return Number(divRoundHalfEven(qtyScaled * priceScaled * TEN(exponent), TEN(QTY_SCALE + f.length)));
}

// Proportional share: round(total * part / whole), all BigInt-safe.
export function share(totalMinor, part, whole) {
  if (whole === 0n) return 0;
  return Number(divRoundHalfEven(BigInt(totalMinor) * part, whole));
}

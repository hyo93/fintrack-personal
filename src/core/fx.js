// FX lookups (AR-7). Rates are MYR per 1 unit of foreign currency, decimal strings.
import { convert } from './money.js';

// Latest rate with date <= asOf, or null. Never silently returns 1 for a foreign currency (AR-7.4).
export function rateOn(fxRates, currency, asOf, base = 'MYR') {
  if (currency === base) return '1';
  let best = null;
  for (const r of fxRates) {
    if (r.deleted || r.currency !== currency || r.date > asOf) continue;
    if (!best || r.date > best.date || (r.date === best.date && r.updatedAt > best.updatedAt)) best = r;
  }
  return best ? best.rateToBase : null;
}

// Returns a converter (minor, currency, date) -> { baseMinor, rate } or null when no rate exists.
export function makeToBase({ fxRates, currencies, base = 'MYR' }) {
  const exp = (code) => currencies.get(code)?.exponent ?? 2;
  return (minor, currency, date) => {
    if (currency === base) return { baseMinor: minor, rate: null };
    const rate = rateOn(fxRates, currency, date, base);
    if (rate == null) return null;
    return { baseMinor: convert(minor, rate, exp(currency), exp(base)), rate };
  };
}

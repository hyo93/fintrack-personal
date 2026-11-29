// Loan interest estimates and payoff projection (ACCOUNTING_RULES §4).
// Pre-filled interest is an estimate; the bank statement is authoritative (AR-4.3).
import { divRoundHalfEven } from './money.js';
import { diffDays, addMonths, monthOf } from './dates.js';

export const INTEREST_METHODS = {
  reducing_balance_daily: 'Reducing balance (daily), most home loans',
  reducing_balance_monthly: 'Reducing balance (monthly)',
  flat: 'Flat rate (hire purchase, most car loans)'
};

// "4.25" -> 42500n (rate in millionths: pct × 10,000)
const rateUnits = (pct) => {
  const [i, f = ''] = String(pct).trim().split('.');
  return BigInt((i || '0') + f.padEnd(4, '0').slice(0, 4));
};

// Interest portion of the next payment.
export function estimateInterest({ outstanding, terms, date, lastPaymentDate, instalmentNo }) {
  if (!terms || outstanding <= 0) return 0;
  const r = rateUnits(terms.annualRatePct);
  const bal = BigInt(outstanding);
  switch (terms.interestMethod) {
    case 'flat': {
      // Rule of 78: total interest spread so earlier instalments carry more.
      const n = BigInt(terms.termMonths || 0);
      if (!n || !terms.principalMinor) return 0;
      const years = BigInt(terms.termMonths);
      const total = divRoundHalfEven(BigInt(terms.principalMinor) * r * years, 1_000_000n * 12n);
      if ((instalmentNo || 1) > Number(n)) return 0; // past the term: no more flat-rate interest
      const k = BigInt(Math.max(1, instalmentNo || 1));
      return Number(divRoundHalfEven(total * (n - k + 1n) * 2n, n * (n + 1n)));
    }
    case 'reducing_balance_daily': {
      const days = BigInt(Math.max(1, lastPaymentDate ? diffDays(lastPaymentDate, date) : 30));
      return Number(divRoundHalfEven(bal * r * days, 1_000_000n * 365n));
    }
    default:
      return Number(divRoundHalfEven(bal * r, 1_000_000n * 12n));
  }
}

// Which instalment number a payment on `date` is (1-based), from the loan start.
export function instalmentNumber(terms, date) {
  if (!terms?.startDate) return 1;
  const [sy, sm] = terms.startDate.split('-').map(Number);
  const [y, m] = date.split('-').map(Number);
  return (y - sy) * 12 + (m - sm) + 1;
}

// Month-by-month projection from today's outstanding balance with the contractual instalment.
// Uses monthly interest (daily averages out to about the same over a year).
export function payoffProjection({ outstanding, terms, fromMonth, maxMonths = 600 }) {
  if (!terms || outstanding <= 0 || !terms.instalmentMinor) return null;
  let bal = outstanding;
  let totalInterest = 0;
  const firstNo = instalmentNumber(terms, `${fromMonth}-01`);
  for (let i = 0; i < maxMonths; i++) {
    const interest = estimateInterest({
      outstanding: bal,
      terms: { ...terms, interestMethod: terms.interestMethod === 'flat' ? 'flat' : 'reducing_balance_monthly' },
      instalmentNo: firstNo + i
    });
    const principal = Math.min(bal, terms.instalmentMinor - interest);
    if (principal <= 0) return { neverPaysOff: true, monthlyInterest: interest };
    bal -= principal;
    totalInterest += interest;
    if (bal <= 0) {
      return { months: i + 1, payoffMonth: addMonths(fromMonth, i), totalInterest };
    }
  }
  return { months: maxMonths, payoffMonth: null, totalInterest };
}

export const currentMonth = (today) => monthOf(today);

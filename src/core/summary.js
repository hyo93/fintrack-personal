// Monthly income / expense summary (AR-10.2), cash basis. All amounts in base minor units.
import { isLive } from './ledger.js';
import { monthOf, addMonths } from './dates.js';

const CONTRACT_INCOME = 'cat-offshore-contract-income';

// basis 'cash' (default, AR-6.9): contract income counts when money arrives; earned-but-unpaid,
// payment differences and write-offs stay out. basis 'accrual': everything as posted.
export function monthlySummary(transactions, categories, month, { basis = 'cash' } = {}) {
  let income = 0;
  let expenses = 0;
  const byCategory = new Map();
  const other = new Map();
  const ids = [];

  for (const tx of transactions) {
    if (!isLive(tx) || monthOf(tx.date) !== month) continue;
    if (basis === 'cash' && (tx.type === 'contract_earned' || tx.type === 'contract_writeoff')) continue;
    if (basis === 'cash' && tx.type === 'contract_receipt') {
      // Cash received is the income; the receivable side and any difference postings are not.
      const cash = tx.postings.filter((p) => p.accountId && p.amountMinor > 0).reduce((s, p) => s + p.baseAmountMinor, 0);
      income += cash;
      byCategory.set(CONTRACT_INCOME, (byCategory.get(CONTRACT_INCOME) || 0) + cash);
      ids.push(tx.id);
      continue;
    }
    let touched = false;
    for (const p of tx.postings) {
      if (!p.categoryId) continue;
      touched = true;
      const cat = categories.get(p.categoryId);
      if (cat && cat.operating && cat.kind === 'income') {
        income -= p.baseAmountMinor;
        byCategory.set(cat.id, (byCategory.get(cat.id) || 0) - p.baseAmountMinor);
      } else if (cat && cat.operating && cat.kind === 'expense') {
        expenses += p.baseAmountMinor;
        byCategory.set(cat.id, (byCategory.get(cat.id) || 0) + p.baseAmountMinor);
      } else {
        // Opening balances, FX, adjustments: "other movements", below the line.
        other.set(p.categoryId, (other.get(p.categoryId) || 0) - p.baseAmountMinor);
      }
    }
    if (touched) ids.push(tx.id);
  }

  const net = income - expenses;
  return {
    month,
    income,
    expenses,
    net,
    savingsRate: income > 0 ? net / income : null, // blank, never NaN/∞ (TC-17)
    byCategory,
    other,
    transactionIds: ids
  };
}

// Mean monthly amount per category over the `months` complete months before `month`.
export function averageByCategory(transactions, categories, month, months = 6, opts) {
  const totals = new Map();
  for (let i = 1; i <= months; i++) {
    const s = monthlySummary(transactions, categories, addMonths(month, -i), opts);
    for (const [id, v] of s.byCategory) totals.set(id, (totals.get(id) || 0) + v);
  }
  return new Map([...totals].map(([id, v]) => [id, Math.round(v / months)]));
}

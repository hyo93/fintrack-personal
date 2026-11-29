// Monthly income / expense summary (AR-10.2), cash basis. All amounts in base minor units.
import { isLive } from './ledger.js';
import { monthOf, addMonths } from './dates.js';

export function monthlySummary(transactions, categories, month) {
  let income = 0;
  let expenses = 0;
  const byCategory = new Map();
  const other = new Map();
  const ids = [];

  for (const tx of transactions) {
    if (!isLive(tx) || monthOf(tx.date) !== month) continue;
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
export function averageByCategory(transactions, categories, month, months = 6) {
  const totals = new Map();
  for (let i = 1; i <= months; i++) {
    const s = monthlySummary(transactions, categories, addMonths(month, -i));
    for (const [id, v] of s.byCategory) totals.set(id, (totals.get(id) || 0) + v);
  }
  return new Map([...totals].map(([id, v]) => [id, Math.round(v / months)]));
}

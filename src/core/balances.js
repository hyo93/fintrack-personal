// Account balances (AR-2.3, AR-5.1) and the register view.
import { isLive } from './ledger.js';

// Raw ledger sum per account, in account currency, for transactions dated <= asOf.
export function accountBalances(transactions, { asOf } = {}) {
  const out = new Map();
  for (const tx of transactions) {
    if (!isLive(tx) || (asOf && tx.date > asOf)) continue;
    for (const p of tx.postings) {
      // The securities sub-ledger is valued by holdings, not counted as cash.
      if (p.accountId && p.subLedger !== 'securities') out.set(p.accountId, (out.get(p.accountId) || 0) + p.amountMinor);
    }
  }
  return out;
}

// Liabilities are shown as a positive "amount owed" (AR-2.3).
export const displayBalance = (account, raw) => (account.class === 'liability' ? -raw : raw);

const byDateThenCreated = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt || '').localeCompare(b.createdAt || ''));

// Oldest-first rows with a running raw balance; the view shows them newest-first.
export function registerRows(transactions, accountId) {
  let running = 0;
  return transactions
    .filter((tx) => isLive(tx) && tx.postings.some((p) => p.accountId === accountId))
    .sort(byDateThenCreated)
    .map((tx) => {
      const amount = tx.postings.filter((p) => p.accountId === accountId && p.subLedger !== 'securities').reduce((s, p) => s + p.amountMinor, 0);
      running += amount;
      return { tx, amount, balance: running };
    });
}

// AR-10.1: sum of liquid accounts converted to base at asOf. Unconvertible amounts are reported, not dropped silently.
export function availableCash(accounts, balances, toBase, asOf) {
  let total = 0;
  const missingFx = [];
  for (const a of accounts) {
    if (!a.liquid || a.archived || a.deleted) continue;
    const raw = balances.get(a.id) || 0;
    const fx = toBase(raw, a.currency, asOf);
    if (fx) total += fx.baseMinor;
    else missingFx.push(a);
  }
  return { total, missingFx };
}

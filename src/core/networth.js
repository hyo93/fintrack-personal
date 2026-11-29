// Balance sheet at a date (ACCOUNTING_RULES §5.1, §10.1).
import { isLive } from './ledger.js';

// Value of a valuation-mode account: latest valuation + ledger flows after it (AR-5.2).
// The opening balance is itself a statement of value, so an older statement entered later can't stack on top of it.
export function valuationValue(account, transactions, valuations, asOf) {
  let latest = null;
  for (const v of valuations) {
    if (v.deleted || v.accountId !== account.id || v.date > asOf) continue;
    if (!latest || v.date > latest.date || (v.date === latest.date && v.updatedAt > latest.updatedAt)) latest = v;
  }
  let opening = null;
  for (const tx of transactions) {
    if (!isLive(tx) || tx.type !== 'opening' || tx.date > asOf) continue;
    const p = tx.postings.find((x) => x.accountId === account.id);
    if (p && (!opening || tx.date > opening.date)) opening = { date: tx.date, valueMinor: p.amountMinor, opening: true };
  }
  if (opening && (!latest || opening.date > latest.date)) {
    // Flows after the opening date still apply below; the opening itself is the base.
    const base = opening;
    let after = 0;
    for (const tx of transactions) {
      if (!isLive(tx) || tx.type === 'opening' || tx.date > asOf || tx.date < base.date) continue;
      for (const p of tx.postings) if (p.accountId === account.id && p.subLedger !== 'securities') after += p.amountMinor;
    }
    return { value: base.valueMinor + after, latest: null };
  }
  let flows = 0;
  for (const tx of transactions) {
    if (!isLive(tx) || tx.type === 'opening' || tx.date > asOf || (latest && tx.date <= latest.date)) continue;
    for (const p of tx.postings) if (p.accountId === account.id && p.subLedger !== 'securities') flows += p.amountMinor;
  }
  return { value: (latest ? latest.valueMinor : 0) + flows, latest };
}

/*
 inputs: { accounts, transactions, valuations, balances (Map raw cash per account),
           holdingsValueByAccount (Map accountId -> minor in account currency), toBase, asOf }
 Returns items per account plus totals in base currency.
*/
export function balanceSheet({ accounts, transactions, valuations, balances, holdingsValueByAccount, toBase, asOf }) {
  const items = [];
  let assets = 0;
  let liabilities = 0;
  let receivables = 0;
  const missing = [];
  for (const a of accounts) {
    if (a.deleted) continue;
    let native;
    let latest = null;
    if (a.valuationMode === 'valuation') {
      ({ value: native, latest } = valuationValue(a, transactions, valuations, asOf));
    } else {
      native = (balances.get(a.id) || 0) + (holdingsValueByAccount?.get(a.id) || 0);
    }
    const shown = a.class === 'liability' ? -native : native;
    const fx = toBase(shown, a.currency, asOf);
    if (!fx) {
      if (shown !== 0) missing.push(a);
      items.push({ account: a, native: shown, base: null, latest });
      continue;
    }
    items.push({ account: a, native: shown, base: fx.baseMinor, latest });
    if (a.type === 'receivable') receivables += fx.baseMinor;
    else if (a.class === 'liability') liabilities += fx.baseMinor;
    else assets += fx.baseMinor;
  }
  const netWorth = assets - liabilities;
  return { items, assets, liabilities, netWorth, receivables, netWorthInclReceivables: netWorth + receivables, missing };
}

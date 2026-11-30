// Offshore contract lifecycle (ACCOUNTING_RULES §6). Pure helpers; the service writes records.
import { isLive } from './ledger.js';
import { diffDays, addDays } from './dates.js';

export const CONTRACT_STATUS = {
  expected: 'Expected',
  confirmed: 'Confirmed',
  earned: 'Earned',
  received: 'Received',
  cancelled: 'Cancelled'
};

// AR-6.1 forward moves plus the allowed undo steps.
const ALLOWED = {
  expected: ['confirmed', 'earned', 'received', 'cancelled'],
  confirmed: ['expected', 'earned', 'received', 'cancelled'],
  earned: ['expected', 'confirmed', 'received', 'cancelled'],
  received: [],
  cancelled: []
};

export const canMove = (from, to) => ALLOWED[from]?.includes(to) ?? false;

// Ledger facts for one contract, in contract currency: earned amount, receivable cleared, cash received (base), written off.
export function contractLedger(contract, transactions, receivableId) {
  let earned = 0;
  let earnedBase = 0;
  let cleared = 0;
  let clearedBase = 0;
  let writtenOff = 0;
  let receivedBase = 0;
  const txs = transactions.filter((t) => isLive(t) && t.contractId === contract.id);
  for (const t of txs) {
    const recv = t.postings.find((p) => p.accountId === receivableId);
    if (t.type === 'contract_earned' && recv) { earned += recv.amountMinor; earnedBase += recv.baseAmountMinor; }
    if (t.type === 'contract_receipt' && recv) {
      cleared -= recv.amountMinor;
      clearedBase -= recv.baseAmountMinor;
      receivedBase += t.postings.filter((p) => p.accountId && p.accountId !== receivableId).reduce((s, p) => s + p.baseAmountMinor, 0);
    }
    if (t.type === 'contract_writeoff' && recv) { writtenOff -= recv.amountMinor; clearedBase -= recv.baseAmountMinor; }
  }
  const outstanding = earned - cleared - writtenOff;
  // Book (historical) MYR value of what is still owed; clearing uses this, not today's rate.
  const outstandingBase = earnedBase - clearedBase;
  return { earned, cleared, writtenOff, outstanding, outstandingBase, receivedBase, transactions: txs };
}

// Net amount still expected to arrive (contract currency) for forecasting.
export function amountStillDue(contract, ledger) {
  if (contract.status === 'cancelled' || contract.status === 'received') return 0;
  if (contract.status === 'earned') return Math.max(0, ledger.outstanding);
  return Math.max(0, contract.netMinor - ledger.cleared);
}

/*
 Contract history (owner request C): real earning capacity from contracts, not a monthly salary.
 rows: [{ contract, receivedBase, paidOn (last receipt date) }]. Days count sign-on to sign-off inclusive,
 unless the contract records actual working days. Income is what was actually received.
*/
export function contractHistory(rows, today) {
  const worked = rows.filter((r) => r.contract.status !== 'cancelled' && r.contract.startDate && r.contract.endDate && r.contract.startDate <= today)
    .sort((a, b) => a.contract.startDate.localeCompare(b.contract.startDate));
  const list = worked.map((r, i) => {
    const c = r.contract;
    const end = c.endDate < today ? c.endDate : today;
    const days = c.workDays ?? diffDays(c.startDate, end) + 1;
    const prev = worked[i - 1]?.contract;
    const gapBefore = prev ? Math.max(0, diffDays(prev.endDate, c.startDate) - 1) : null;
    return { contract: c, days, gapBefore, receivedBase: r.receivedBase, paidOn: r.paidOn, ongoing: c.endDate >= today };
  });
  const byYear = new Map();
  for (const x of list) {
    const y = x.contract.endDate.slice(0, 4);
    const e = byYear.get(y) || { year: y, contracts: 0, days: 0, received: 0 };
    e.contracts += 1; e.days += x.days; e.received += x.receivedBase;
    byYear.set(y, e);
  }
  const paid = list.filter((x) => x.receivedBase > 0);
  const gaps = list.map((x) => x.gapBefore).filter((g) => g != null);
  // Last 12 months: days worked inside the window and money received inside it.
  const from = addDays(today, -364);
  const days12 = list.reduce((s, x) => {
    const a = x.contract.startDate > from ? x.contract.startDate : from;
    const b = x.contract.endDate < today ? x.contract.endDate : today;
    return s + (b >= a ? (x.contract.workDays != null && a === x.contract.startDate && b === x.contract.endDate ? x.contract.workDays : diffDays(a, b) + 1) : 0);
  }, 0);
  const received12 = rows.reduce((s, r) => s + (r.receipts || []).filter((t) => t.date >= from && t.date <= today).reduce((a, t) => a + t.base, 0), 0);
  const totalDays = paid.reduce((s, x) => s + x.days, 0);
  return {
    list: list.reverse(),
    years: [...byYear.values()].sort((a, b) => b.year.localeCompare(a.year)),
    avgPerContract: paid.length ? Math.round(paid.reduce((s, x) => s + x.receivedBase, 0) / paid.length) : null,
    avgPerDay: totalDays ? Math.round(paid.reduce((s, x) => s + x.receivedBase, 0) / totalDays) : null,
    avgGapDays: gaps.length ? Math.round(gaps.reduce((s, g) => s + g, 0) / gaps.length) : null,
    avgDays: list.length ? Math.round(list.reduce((s, x) => s + x.days, 0) / list.length) : null,
    days12, received12
  };
}

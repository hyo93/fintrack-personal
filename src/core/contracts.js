// Offshore contract lifecycle (ACCOUNTING_RULES §6). Pure helpers; the service writes records.
import { isLive } from './ledger.js';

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

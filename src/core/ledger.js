// Turns a user-level entry into balanced postings (ACCOUNTING_RULES §2–3).
// Sign convention: debit positive, credit negative. Category postings are in base currency.
import { sum } from './money.js';

export class LedgerError extends Error {}

export const TX_TYPES = {
  expense: 'Expense',
  income: 'Income',
  transfer: 'Transfer',
  card_payment: 'Card payment',
  loan_payment: 'Loan payment',
  trade: 'Investment trade',
  contract_earned: 'Contract earned',
  contract_receipt: 'Contract payment',
  contract_writeoff: 'Contract write-off',
  refund: 'Refund',
  adjustment: 'Balance adjustment',
  opening: 'Opening balance'
};

export const SYSTEM_CATEGORY = {
  opening: 'cat-opening-balance-equity',
  fx: 'cat-fx-gain-loss',
  adjustment: 'cat-balance-adjustment',
  interest: 'cat-loan-interest',
  contractIncome: 'cat-offshore-contract-income',
  badDebt: 'cat-bad-debt',
  deductions: 'cat-fees-charges'
};

/*
 entry: {
   type, date,
   accountId,                 // source / the account (expense, income, refund, adjustment, opening)
   toAccountId,               // transfer, card_payment
   amountMinor,               // in accountId's currency; signed only for adjustment
   toAmountMinor,             // transfer into a different currency
   lines: [{ categoryId, amountMinor, memo }]  // expense/income/refund; amounts in account currency
 }
 ctx: { accounts: Map, toBase(minor, currency, date) -> { baseMinor, rate } | null, uuid() }
*/
export function buildPostings(entry, ctx) {
  if (!isValidDate(entry.date)) throw new LedgerError('Choose a valid date');
  const account = need(ctx.accounts.get(entry.accountId), 'Choose an account');
  const p = (fields) => ({ id: ctx.uuid(), ...fields });

  const accountPosting = (acc, minor) => {
    const fx = ctx.toBase(minor, acc.currency, entry.date);
    if (!fx) throw new LedgerError(`No ${acc.currency} exchange rate on or before ${entry.date}. Add one in Settings → FX rates.`);
    return p({ accountId: acc.id, amountMinor: minor, currency: acc.currency, baseAmountMinor: fx.baseMinor, fxRate: fx.rate });
  };
  const categoryPosting = (categoryId, baseMinor, memo) =>
    p({ categoryId, amountMinor: baseMinor, currency: 'MYR', baseAmountMinor: baseMinor, fxRate: null, ...(memo ? { memo } : {}) });

  switch (entry.type) {
    case 'expense':
    case 'refund':
    case 'income': {
      const lines = (entry.lines || []).filter((l) => l.amountMinor);
      if (!lines.length) throw new LedgerError('Enter an amount');
      for (const l of lines) {
        need(l.categoryId, 'Choose a category for every line');
        if (l.amountMinor <= 0) throw new LedgerError('Amounts must be positive');
      }
      // expense: category debit, account credit. income & refund: the reverse.
      const dir = entry.type === 'expense' ? 1 : -1;
      const catPostings = lines.map((l) => {
        const fx = ctx.toBase(l.amountMinor, account.currency, entry.date);
        if (!fx) throw new LedgerError(`No ${account.currency} exchange rate on or before ${entry.date}.`);
        return categoryPosting(l.categoryId, dir * fx.baseMinor, l.memo);
      });
      const acc = accountPosting(account, -dir * sum(lines.map((l) => l.amountMinor)));
      // Base of the account side is the negated sum of category sides, so rounding can't unbalance it.
      acc.baseAmountMinor = -sum(catPostings.map((c) => c.baseAmountMinor));
      return [acc, ...catPostings];
    }

    case 'transfer':
    case 'card_payment': {
      const to = need(ctx.accounts.get(entry.toAccountId), 'Choose the account to transfer to');
      if (to.id === account.id) throw new LedgerError('From and To must be different accounts');
      if (entry.type === 'card_payment' && to.type !== 'credit_card') throw new LedgerError('Card payments must go to a credit card account');
      positive(entry.amountMinor);
      const toAmount = to.currency === account.currency ? entry.amountMinor : entry.toAmountMinor;
      positive(toAmount, `Enter the amount received in ${to.currency}`);
      const from = accountPosting(account, -entry.amountMinor);
      const into = accountPosting(to, toAmount);
      const out = [from, into];
      const diff = -(from.baseAmountMinor + into.baseAmountMinor);
      if (diff !== 0) out.push(categoryPosting(SYSTEM_CATEGORY.fx, diff, 'FX difference')); // AR-3.5
      return out;
    }

    case 'loan_payment': {
      // AR-4.2: only interest is an expense; principal is a transfer that reduces the debt.
      const loan = need(ctx.accounts.get(entry.toAccountId), 'Choose the loan');
      if (loan.id === account.id) throw new LedgerError('From and To must be different accounts');
      if (loan.class !== 'liability' || loan.type === 'credit_card') throw new LedgerError('Choose a loan account');
      if (loan.currency !== account.currency) throw new LedgerError('Loan and paying account must use the same currency');
      positive(entry.amountMinor);
      const interest = entry.interestMinor || 0;
      if (!Number.isInteger(interest) || interest < 0 || interest > entry.amountMinor) throw new LedgerError('Interest must be between zero and the payment amount');
      const principal = entry.amountMinor - interest;
      const out = [accountPosting(account, -entry.amountMinor)];
      if (principal > 0) out.push(accountPosting(loan, principal));
      // Interest takes whatever base amount balances the account side (exact in MYR, rounding-safe in FX).
      if (interest > 0) out.push(categoryPosting(SYSTEM_CATEGORY.interest, -sum(out.map((p) => p.baseAmountMinor)), 'Interest'));
      return out;
    }

    case 'trade': {
      // Cash moves against the account's securities sub-ledger: no income or expense (AR-5.7).
      const gross = entry.grossMinor;
      positive(gross, 'Enter quantity and price');
      const dir = entry.side === 'buy' ? -1 : 1;
      const cash = accountPosting(account, dir * gross);
      const sec = accountPosting(account, -dir * gross);
      sec.subLedger = 'securities';
      return [cash, sec];
    }

    case 'contract_earned': {
      // AR-6.2: income recognised when earned; money is owed, not in the bank.
      positive(entry.amountMinor);
      const recv = accountPosting(account, entry.amountMinor);
      return [recv, categoryPosting(SYSTEM_CATEGORY.contractIncome, -recv.baseAmountMinor, entry.description)];
    }

    case 'contract_receipt': {
      // AR-6.3: cash in, receivable down. Not income again.
      // amountMinor: received into accountId (its currency). toAmountMinor: receivable cleared (contract currency).
      const recvAcc = need(ctx.accounts.get(entry.toAccountId), 'Missing receivable account');
      positive(entry.amountMinor, 'Enter the amount received');
      positive(entry.toAmountMinor, 'Enter how much of the contract this payment covers');
      const bank = accountPosting(account, entry.amountMinor);
      const recv = accountPosting(recvAcc, -entry.toAmountMinor);
      // Clear the receivable at the rate it was booked at, so the FX gain/loss shows (TC-09).
      if (entry.toBaseMinor != null) recv.baseAmountMinor = -entry.toBaseMinor;
      const out = [bank, recv];
      const diff = -(bank.baseAmountMinor + recv.baseAmountMinor);
      // AR-6.5. Same currency: the native shortfall/excess is a deduction or extra income (valued at the
      // book rate); whatever is left is exchange-rate movement. Different currencies: all FX.
      let deduction = 0;
      if (recvAcc.currency === account.currency && entry.toAmountMinor !== entry.amountMinor) {
        deduction = Math.round((-recv.baseAmountMinor * (entry.toAmountMinor - entry.amountMinor)) / entry.toAmountMinor);
        if (deduction > 0) out.push(categoryPosting(entry.differenceCategoryId || SYSTEM_CATEGORY.deductions, deduction, 'Deducted from payment'));
        if (deduction < 0) out.push(categoryPosting(SYSTEM_CATEGORY.contractIncome, deduction, 'Paid more than expected'));
      }
      if (diff - deduction !== 0) out.push(categoryPosting(SYSTEM_CATEGORY.fx, diff - deduction, 'FX difference'));
      return out;
    }

    case 'contract_writeoff': {
      // AR-6.7: client never pays.
      positive(entry.amountMinor);
      const recv = accountPosting(account, -entry.amountMinor);
      if (entry.toBaseMinor != null) recv.baseAmountMinor = -entry.toBaseMinor; // book rate, like receipts
      return [recv, categoryPosting(SYSTEM_CATEGORY.badDebt, -recv.baseAmountMinor, 'Contract written off')];
    }

    case 'adjustment': {
      if (!Number.isInteger(entry.amountMinor) || entry.amountMinor === 0) throw new LedgerError('Adjustment amount must not be zero');
      const acc = accountPosting(account, entry.amountMinor);
      return [acc, categoryPosting(SYSTEM_CATEGORY.adjustment, -acc.baseAmountMinor)];
    }

    case 'opening': {
      // amountMinor is the raw ledger amount: positive for money held, negative for debt owed.
      if (!Number.isInteger(entry.amountMinor) || entry.amountMinor === 0) throw new LedgerError('Opening balance must not be zero');
      const acc = accountPosting(account, entry.amountMinor);
      return [acc, categoryPosting(SYSTEM_CATEGORY.opening, -acc.baseAmountMinor)];
    }

    default:
      throw new LedgerError(`Unknown transaction type "${entry.type}"`);
  }
}

// AR-2.1 and DATABASE_SCHEMA §4 constraints 1–2.
export function validatePostings(postings, accounts) {
  if (!Array.isArray(postings) || postings.length < 2) throw new LedgerError('A transaction needs at least two postings');
  for (const p of postings) {
    if (Boolean(p.accountId) === Boolean(p.categoryId)) throw new LedgerError('Each posting needs exactly one account or category');
    if (!Number.isSafeInteger(p.amountMinor) || !Number.isSafeInteger(p.baseAmountMinor)) throw new LedgerError('Posting amounts must be integers');
    if (p.accountId && accounts && accounts.get(p.accountId)?.currency !== p.currency) throw new LedgerError('Posting currency must match its account');
  }
  if (sum(postings.map((p) => p.baseAmountMinor)) !== 0) throw new LedgerError('Postings do not balance');
}

// Postings that count: not void, not deleted.
export const isLive = (tx) => !tx.deleted && tx.status !== 'void';

// Real calendar date in YYYY-MM-DD form (rejects '', 2026-02-30, etc).
export function isValidDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

function need(v, msg) {
  if (!v) throw new LedgerError(msg);
  return v;
}

function positive(v, msg = 'Enter an amount greater than zero') {
  if (!Number.isInteger(v) || v <= 0) throw new LedgerError(msg);
}

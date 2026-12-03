// Phase 03 services: accounts, transactions, recurring, budgets, FX, categories.
// Views call these; these call core (pure rules) + repo (encrypted storage).
import { buildPostings, validatePostings, isLive, isValidDate, LedgerError } from '../core/ledger.js';
import { accountBalances, availableCash } from '../core/balances.js';
import { makeToBase } from '../core/fx.js';
import { findPossibleDuplicates } from '../core/duplicates.js';
import { ACCOUNT_TYPES } from '../core/accounts.js';
import { todayISO, monthOf, addMonths, dayInMonth, addDays } from '../core/dates.js';
import { occurrences } from '../core/recurring.js';
import { monthlySummary } from '../core/summary.js';
import { formatAmount } from '../core/money.js';
import { contractLedger, amountStillDue, canMove, CONTRACT_STATUS, contractHistory } from '../core/contracts.js';
import { projectCashflow, runway } from '../core/forecast.js';
import { isLoan } from '../core/accounts.js';
import { goalsOverview, freeToAllocate, allocationTotals, GOAL_TYPES, nextDue } from '../core/goals.js';
import { DEFAULT_PLAN, EARMARK_KEYS, gapUntilNextPay, recommendSplit, monthsUntil } from '../core/allocation.js';
import { monthlyCommitments } from '../core/commitments.js';
import { liquidityTier, monthlyBurn, signOffReserve, spentOver, signOffScenario, noIncomeTable, workStatus, trailing12, debtRatios } from '../core/position.js';
import { periodMonths, cashflowByMonth } from '../core/reports.js';
import { flagsFor } from '../database/migrations/003-personal-categories.js';
import { computeHoldings, valueHoldings, heldQuantity, lowestPosition } from '../core/holdings.js';
import { balanceSheet } from '../core/networth.js';
import { parseDecimal, formatDecimal, lineValue, share } from '../core/decimal.js';
import { estimateInterest, instalmentNumber, payoffProjection } from '../core/loans.js';

export { LedgerError };

// Read-model helpers -------------------------------------------------------

export function lookups(repo) {
  const accounts = new Map(repo.all('accounts').map((a) => [a.id, a]));
  const categories = new Map(repo.all('categories', { includeDeleted: true }).map((c) => [c.id, c]));
  const currencies = new Map(repo.all('currencies').map((c) => [c.code, c]));
  const toBase = makeToBase({ fxRates: repo.all('fxRates'), currencies });
  return { accounts, categories, currencies, toBase };
}

export const liveTransactions = (repo) => repo.all('transactions').filter(isLive);

export function balances(repo, asOf) {
  return accountBalances(repo.all('transactions'), { asOf });
}

export function cashPosition(repo, asOf = todayISO()) {
  const { toBase } = lookups(repo);
  return availableCash(repo.all('accounts'), balances(repo, asOf), toBase, asOf);
}

// Accounts -----------------------------------------------------------------

// form: { id?, name, type, currency, liquid, institution, notes, openingMinor?, openingDate? }
// openingMinor is entered as the user sees it: money held, or amount owed for a card.
export async function saveAccount(repo, form) {
  const def = ACCOUNT_TYPES[form.type];
  if (!def) throw new LedgerError('Choose an account type');
  if (!form.name?.trim()) throw new LedgerError('Enter a name');
  const prev = form.id ? repo.get('accounts', form.id) : null;
  const used = prev && hasTransactions(repo, prev.id);
  if (used && prev.currency !== form.currency) throw new LedgerError('Currency can’t change once the account has transactions');
  // Balance signs depend on asset vs liability, so the class is fixed once used.
  if (used && prev.class !== def.class) throw new LedgerError(`Can’t change to ${def.label}: existing balances would flip sign. Create a new account instead.`);
  // Check the opening balance can be booked before saving anything, so a failure can't leave a half-created account.
  const openingDate = form.openingDate || todayISO();
  if (!prev && form.openingMinor) {
    if (!isValidDate(openingDate)) throw new LedgerError('Choose a valid date for the opening balance');
    if (!lookups(repo).toBase(form.openingMinor, form.currency, openingDate)) {
      throw new LedgerError(`No ${form.currency} exchange rate on or before ${openingDate}. Add one in Settings → FX rates first.`);
    }
  }
  const account = await repo.put('accounts', {
    ...(prev || {}),
    id: form.id,
    name: form.name.trim(),
    type: form.type,
    class: def.class,
    currency: form.currency,
    liquid: form.liquid ?? def.liquid,
    valuationMode: def.mode || 'ledger',
    institution: form.institution?.trim() || '',
    // A loan can be secured on a property, so the property's equity can be shown (DATABASE_SCHEMA linkedAssetAccountId).
    // null/'' clears the link; leaving the field out keeps the old one.
    linkedAssetAccountId: def.loan ? ('linkedAssetAccountId' in form ? form.linkedAssetAccountId || null : prev?.linkedAssetAccountId ?? null) : null,
    notes: form.notes?.trim() || '',
    openingDate: prev?.openingDate || openingDate,
    archived: prev?.archived || false,
    sortOrder: prev?.sortOrder ?? repo.all('accounts').length
  });
  if (!prev && form.openingMinor) {
    await saveTransaction(repo, {
      type: 'opening',
      date: openingDate,
      description: 'Opening balance',
      accountId: account.id,
      amountMinor: def.class === 'liability' ? -form.openingMinor : form.openingMinor,
      clientRequestId: globalThis.crypto.randomUUID()
    });
  }
  return account;
}

export const hasTransactions = (repo, accountId) =>
  repo.all('transactions').some((t) => t.postings.some((p) => p.accountId === accountId));

export async function setAccountArchived(repo, id, archived) {
  return repo.put('accounts', { ...repo.get('accounts', id), archived });
}

// Statement balance as the user sees it (owed for cards). Posts the difference (AR-3.10).
export async function reconcile(repo, accountId, statementMinor, date) {
  const account = repo.get('accounts', accountId);
  const target = account.class === 'liability' ? -statementMinor : statementMinor;
  const current = balances(repo, date).get(accountId) || 0;
  const delta = target - current;
  if (delta === 0) return null;
  return saveTransaction(repo, {
    type: 'adjustment', date, accountId, amountMinor: delta,
    description: 'Reconciliation adjustment',
    clientRequestId: globalThis.crypto.randomUUID()
  });
}

// Transactions -------------------------------------------------------------

// Builds the record without saving, so the UI can show duplicate warnings first.
export function prepareTransaction(repo, entry) {
  const { accounts, categories, toBase } = lookups(repo);
  const prev = entry.id ? repo.get('transactions', entry.id) : null;
  // New transactions can't use archived accounts/categories (DATABASE_SCHEMA §4.3); edits may keep them.
  if (!prev) {
    for (const id of [entry.accountId, entry.toAccountId].filter(Boolean)) {
      if (accounts.get(id)?.archived) throw new LedgerError('That account is archived');
    }
    for (const l of entry.lines || []) {
      if (categories.get(l.categoryId)?.archived) throw new LedgerError('That category is archived');
    }
  }
  const postings = buildPostings(entry, { accounts, toBase, uuid: () => globalThis.crypto.randomUUID() });
  validatePostings(postings, accounts);
  const { id, clientRequestId, recurringTemplateId, recurringDueDate, contractId, description = '', notes = '', ...rest } = entry;
  return {
    ...(prev || {}),
    id: prev?.id,
    type: entry.type,
    date: entry.date,
    description: description.trim(),
    notes: notes.trim(),
    status: prev?.status || 'posted',
    postings,
    entry: { ...rest, type: entry.type, date: entry.date }, // what the form needs to re-open it
    clientRequestId: prev?.clientRequestId || clientRequestId,
    recurringTemplateId: prev?.recurringTemplateId || recurringTemplateId || null,
    recurringDueDate: prev?.recurringDueDate || recurringDueDate || null,
    contractId: prev?.contractId || contractId || null
  };
}

export function duplicatesFor(repo, record) {
  const days = repo.get('settings', 'settings')?.duplicateWindowDays ?? 3;
  return findPossibleDuplicates(record, repo.all('transactions'), days);
}

// Idempotent: a repeated clientRequestId or recurring (template, due date) updates/returns
// the existing record instead of creating a second one (AR-9.1, AR-9.3).
export async function saveTransaction(repo, entry) {
  const record = prepareTransaction(repo, entry);
  if (!record.id) {
    const all = repo.all('transactions');
    const same = all.find((t) => record.clientRequestId && t.clientRequestId === record.clientRequestId);
    if (same) record.id = same.id;
    else if (record.recurringTemplateId) {
      const done = all.find((t) => isLive(t) && t.recurringTemplateId === record.recurringTemplateId && t.recurringDueDate === record.recurringDueDate);
      if (done) return done;
    }
    // Even two saves racing each other land on the same record.
    record.id ||= record.clientRequestId;
  }
  return repo.put('transactions', record);
}

// Removing a buy (by delete or void) must not leave a later sell uncovered.
function guardTradeRemoval(repo, id) {
  const tx = repo.get('transactions', id);
  if (tx?.contractId) throw new LedgerError('This entry belongs to a contract. Change it from the contract (undo earned, or cancel).');
  if (tx?.type !== 'trade') return;
  const rest = repo.all('transactions').filter((t) => t.id !== id);
  if (lowestPosition(rest, tx.entry.accountId, tx.entry.instrumentId) < 0n) {
    throw new LedgerError('Later sales depend on this buy. Delete those sales first, or record the corrected buy before removing this one.');
  }
}

export async function deleteTransaction(repo, id) {
  guardTradeRemoval(repo, id);
  return repo.remove('transactions', id);
}
export const undeleteTransaction = (repo, id) => repo.undelete('transactions', id);

export async function setVoid(repo, id, isVoid) {
  if (isVoid) guardTradeRemoval(repo, id);
  return repo.put('transactions', { ...repo.get('transactions', id), status: isVoid ? 'void' : 'posted' }, { action: 'void' });
}

// Recurring ---------------------------------------------------------------

export async function saveTemplate(repo, { id, name, entry, schedule, amountIsEstimate = false, active = true }) {
  const prev = id ? repo.get('recurringTemplates', id) : null;
  return repo.put('recurringTemplates', {
    ...(prev || {}), id, name: name.trim(), transactionTemplate: entry, schedule, amountIsEstimate,
    forecastInclude: prev?.forecastInclude ?? true, active, skippedDates: prev?.skippedDates || []
  });
}

export async function skipDue(repo, templateId, dueDate) {
  const t = repo.get('recurringTemplates', templateId);
  return repo.put('recurringTemplates', { ...t, skippedDates: [...(t.skippedDates || []), dueDate] });
}

// Budgets -----------------------------------------------------------------

export async function setBudget(repo, month, categoryId, amountMinor) {
  if (amountMinor != null && (!Number.isSafeInteger(amountMinor) || amountMinor < 0)) throw new LedgerError('Budget must be zero or more');
  const existing = repo.all('budgets').find((b) => b.month === month && b.categoryId === categoryId);
  if (existing && !amountMinor) return repo.remove('budgets', existing.id);
  if (!amountMinor) return null;
  return repo.put('budgets', { ...(existing || {}), month, categoryId, amountMinor, currency: 'MYR' });
}

// Replaces the month's budgets: categories missing from `amounts` (or ≤ 0) are removed.
export async function replaceBudgets(repo, month, amounts) {
  const existing = new Map(repo.all('budgets').filter((b) => b.month === month).map((b) => [b.categoryId, b]));
  const keep = [...amounts].filter(([, v]) => v > 0);
  const records = keep.map(([categoryId, amountMinor]) =>
    ({ ...(existing.get(categoryId) || {}), month, categoryId, amountMinor, currency: 'MYR' }));
  const keepIds = new Set(keep.map(([id]) => id));
  for (const [id, b] of existing) if (!keepIds.has(id)) records.push({ ...b, deleted: true });
  return repo.putMany('budgets', records, { reason: `Budgets for ${month}` });
}

// FX & categories ----------------------------------------------------------

export async function addFxRate(repo, { currency, date, rateToBase, source = '' }) {
  if (!/^\d+(\.\d+)?$/.test(String(rateToBase).trim()) || Number(rateToBase) <= 0) throw new LedgerError('Enter a rate such as 4.4650');
  return repo.put('fxRates', { currency, date, rateToBase: String(rateToBase).trim(), source: source.trim() });
}

export async function saveCategory(repo, { id, name, kind, parentId = null, essential = false, fixed = false, spendingType }) {
  if (!name?.trim()) throw new LedgerError('Enter a name');
  const prev = id ? repo.get('categories', id) : null;
  if (prev?.system) throw new LedgerError('System categories can’t be edited');
  // Two levels only: a parent must be a top-level category, and a category with children stays top-level.
  if (parentId) {
    const parent = repo.get('categories', parentId);
    if (!parent || parent.id === id || parent.parentId) throw new LedgerError('Choose a top-level category as the parent');
    if (id && repo.all('categories').some((c) => c.parentId === id)) throw new LedgerError('This category has sub-categories, so it can’t have a parent');
  }
  return repo.put('categories', {
    ...(prev || { operating: true, system: false, archived: false }),
    id, name: name.trim(), kind: prev?.kind || kind, parentId,
    // The spending type decides the essential/fixed flags the runway and forecast use.
    ...((prev?.kind || kind) === 'expense' ? { spendingType: spendingType || prev?.spendingType || 'discretionary', ...flagsFor(spendingType || prev?.spendingType || 'discretionary') } : { essential, fixed })
  });
}

export async function setCategoryArchived(repo, id, archived) {
  const c = repo.get('categories', id);
  if (c.system) throw new LedgerError('System categories can’t be archived');
  return repo.put('categories', { ...c, archived });
}

// Phase 04: investments, valuations, loans, net worth --------------------------

export const ASSET_CLASSES = {
  my_equity: 'Bursa shares', us_equity: 'US shares', etf: 'ETF', reit: 'REIT',
  unit_trust: 'Unit trust', crypto: 'Crypto', bond: 'Bond', other: 'Other'
};

export function holdingRows(repo, asOf = todayISO()) {
  const { accounts, currencies } = lookups(repo);
  const exponentOf = (tx) => currencies.get(accounts.get(tx.entry.accountId)?.currency)?.exponent ?? 2;
  const instruments = new Map(repo.all('instruments').map((i) => [i.id, i]));
  const holdings = computeHoldings(repo.all('transactions'), { asOf, exponentOf });
  return valueHoldings(holdings, { prices: repo.all('prices'), instruments, currencies, asOf });
}

export function netWorthAt(repo, asOf = todayISO()) {
  const { toBase } = lookups(repo);
  const hv = new Map();
  const rows = holdingRows(repo, asOf);
  for (const r of rows) hv.set(r.accountId, (hv.get(r.accountId) || 0) + r.marketValue);
  const sheet = balanceSheet({
    accounts: repo.all('accounts'), transactions: repo.all('transactions'), valuations: repo.all('valuations'),
    balances: balances(repo, asOf), holdingsValueByAccount: hv, toBase, asOf
  });
  return { ...sheet, holdings: rows };
}

export async function saveInstrument(repo, { id, symbol, name, assetClass = 'other', currency, exchange = '' }) {
  if (!symbol?.trim()) throw new LedgerError('Enter a symbol, e.g. 1155.KL or VOO');
  const sym = symbol.trim().toUpperCase();
  const dup = repo.all('instruments').find((i) => i.symbol === sym && i.currency === currency && i.id !== id);
  if (dup) return dup;
  return repo.put('instruments', { ...(id ? repo.get('instruments', id) : {}), id, symbol: sym, name: (name || sym).trim(), assetClass, currency, exchange });
}

// form: { accountId, instrumentId, side, quantity, price, feesMinor, date, clientRequestId }
export async function saveTrade(repo, form) {
  const { accounts, currencies } = lookups(repo);
  const account = accounts.get(form.accountId);
  if (!account || account.valuationMode !== 'holdings') throw new LedgerError('Choose a brokerage or crypto account');
  const inst = repo.get('instruments', form.instrumentId);
  if (!inst) throw new LedgerError('Choose what you bought or sold');
  if (inst.currency !== account.currency) throw new LedgerError(`${inst.symbol} trades in ${inst.currency}; use a ${inst.currency} account`);
  let qty;
  try {
    qty = parseDecimal(form.quantity);
    parseDecimal(form.price, 8);
  } catch (e) {
    throw new LedgerError(e.message);
  }
  if (qty <= 0n) throw new LedgerError('Quantity must be more than zero');
  const fees = form.feesMinor || 0;
  if (fees < 0) throw new LedgerError('Fees can’t be negative');
  if (form.side === 'sell') {
    const held = heldQuantity(repo.all('transactions'), account.id, inst.id, { asOf: form.date });
    if (qty > held) throw new LedgerError(`You hold ${formatDecimal(held)} ${inst.symbol} on that date; can’t sell more (AR-5.14)`);
    // Later sells must still be covered once this one is in.
    const candidate = { id: '__new', type: 'trade', status: 'posted', date: form.date, createdAt: '\uffff', entry: { accountId: account.id, instrumentId: inst.id, side: 'sell', quantity: formatDecimal(qty).replace(/,/g, '') } };
    if (lowestPosition([...repo.all('transactions'), candidate], account.id, inst.id) < 0n) {
      throw new LedgerError(`A later sale of ${inst.symbol} would no longer be covered. Check the date.`);
    }
  }
  const value = lineValue(qty, form.price, currencies.get(account.currency)?.exponent ?? 2);
  return saveTransaction(repo, {
    type: 'trade', date: form.date, accountId: account.id, instrumentId: inst.id, side: form.side,
    quantity: formatDecimal(qty).replace(/,/g, ''), price: String(form.price).trim(), feesMinor: fees,
    grossMinor: form.side === 'buy' ? value + fees : value - fees,
    description: `${form.side === 'buy' ? 'Buy' : 'Sell'} ${formatDecimal(qty)} ${inst.symbol}`,
    clientRequestId: form.clientRequestId
  });
}

export async function addPrice(repo, { instrumentId, date, price, source = '' }) {
  try { parseDecimal(price, 8); } catch (e) { throw new LedgerError(e.message); }
  if (!isValidDate(date)) throw new LedgerError('Choose a valid date');
  const inst = repo.get('instruments', instrumentId);
  if (!inst) throw new LedgerError('That instrument no longer exists');
  const same = repo.all('prices').find((p) => p.instrumentId === instrumentId && p.date === date);
  return repo.put('prices', { ...(same || {}), instrumentId, date, price: String(price).trim(), currency: inst.currency, source });
}

export async function addValuation(repo, { accountId, date, valueMinor, source = '' }) {
  if (!isValidDate(date)) throw new LedgerError('Choose a valid date');
  if (!Number.isSafeInteger(valueMinor) || valueMinor < 0) throw new LedgerError('Enter the value shown on your statement');
  const account = repo.get('accounts', accountId);
  if (account?.valuationMode !== 'valuation') throw new LedgerError('This account isn’t valued by statement');
  const same = repo.all('valuations').find((v) => v.accountId === accountId && v.date === date);
  return repo.put('valuations', { ...(same || {}), accountId, date, valueMinor, currency: account.currency, source: source.trim() });
}

export const loanTermsFor = (repo, accountId) => repo.all('loanTerms').find((t) => t.accountId === accountId) || null;

// Throws before anything is saved, so a bad rate can't leave a loan account without terms.
export function validateLoanTerms(terms) {
  const r = String(terms.annualRatePct ?? '').trim();
  if (r && !/^\d+(\.\d{1,4})?$/.test(r)) throw new LedgerError('Interest rate like 4.25 (percent per year)');
  if (terms.startDate && !isValidDate(terms.startDate)) throw new LedgerError('Choose a valid first instalment date');
  if (terms.instalmentMinor != null && (!Number.isSafeInteger(terms.instalmentMinor) || terms.instalmentMinor < 0)) throw new LedgerError('Instalment must be zero or more');
}

export async function saveLoanTerms(repo, accountId, terms) {
  validateLoanTerms(terms);
  const r = String(terms.annualRatePct ?? '').trim();
  const prev = loanTermsFor(repo, accountId);
  return repo.put('loanTerms', {
    ...(prev || {}), accountId,
    annualRatePct: r || '0',
    instalmentMinor: terms.instalmentMinor || 0,
    paymentDay: terms.paymentDay ? Math.min(31, Math.max(1, Number(terms.paymentDay))) : null,
    interestMethod: terms.interestMethod || 'reducing_balance_daily',
    principalMinor: terms.principalMinor || 0,
    termMonths: terms.termMonths ? Number(terms.termMonths) : 0,
    startDate: terms.startDate && isValidDate(terms.startDate) ? terms.startDate : null,
    paymentAccountId: terms.paymentAccountId || null
  });
}

// Interest estimate for a payment on `date` (AR-4.3 pre-fill; user can override).
export function suggestLoanInterest(repo, loanId, date) {
  const terms = loanTermsFor(repo, loanId);
  if (!terms) return 0;
  const outstanding = -(balances(repo, date).get(loanId) || 0);
  const last = repo.all('transactions')
    .filter((t) => isLive(t) && t.type === 'loan_payment' && t.entry?.toAccountId === loanId && t.date < date)
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  return estimateInterest({ outstanding, terms, date, lastPaymentDate: last?.date, instalmentNo: instalmentNumber(terms, date) });
}

// Phase 05: offshore contracts and forecast -------------------------------------

export async function receivableAccount(repo, currency) {
  const existing = repo.all('accounts').find((a) => a.type === 'receivable' && a.currency === currency);
  if (existing) return existing;
  return repo.put('accounts', {
    name: `Owed to you (${currency})`, type: 'receivable', class: 'asset', currency, liquid: false,
    valuationMode: 'ledger', institution: '', notes: 'System account for earned, unpaid contract income',
    openingDate: todayISO(), archived: false, sortOrder: 9999
  });
}

export function contractState(repo, contract) {
  const recv = repo.all('accounts').find((a) => a.type === 'receivable' && a.currency === contract.currency);
  const ledger = contractLedger(contract, repo.all('transactions'), recv?.id);
  return { ledger, due: amountStillDue(contract, ledger), receivableId: recv?.id };
}

// Contract history: each contract with the money actually received and when (owner request C).
export function contractHistoryFor(repo, today = todayISO()) {
  const rows = repo.all('contracts').filter((c) => !c.deleted).map((c) => {
    const { ledger, receivableId } = contractState(repo, c);
    const receipts = ledger.transactions.filter((t) => t.type === 'contract_receipt')
      .map((t) => ({ date: t.date, base: t.postings.filter((p) => p.accountId && p.accountId !== receivableId).reduce((s, p) => s + p.baseAmountMinor, 0) }));
    return { contract: c, receivedBase: ledger.receivedBase, paidOn: receipts.map((r) => r.date).sort().at(-1) || null, receipts };
  });
  return contractHistory(rows, today);
}

// form: { id?, title, client, status, probabilityPct, startDate, endDate, expectedPayDate, grossMinor, deductionsMinor, netMinor, currency, depositAccountId, notes }
export async function saveContract(repo, form) {
  if (!form.title?.trim()) throw new LedgerError('Give the contract a name, e.g. “FPSO hitch Jan”');
  const prev = form.id ? repo.get('contracts', form.id) : null;
  const gross = form.grossMinor || 0;
  const deductions = form.deductionsMinor || 0;
  const net = gross ? gross - deductions : form.netMinor;
  if (!Number.isSafeInteger(net) || net <= 0) throw new LedgerError('Enter the amount you expect to receive');
  if (deductions < 0 || deductions > gross) throw new LedgerError('Deductions must be between zero and the gross amount');
  if (!isValidDate(form.expectedPayDate)) throw new LedgerError('Choose the expected payment date');
  for (const d of [form.startDate, form.endDate]) if (d && !isValidDate(d)) throw new LedgerError('Check the work dates');
  if (form.startDate && form.endDate && form.endDate < form.startDate) throw new LedgerError('Work end date is before the start date');
  const prob = form.probabilityPct == null || form.probabilityPct === '' ? 100 : Number(form.probabilityPct);
  if (!(prob >= 0 && prob <= 100)) throw new LedgerError('Probability must be between 0 and 100');
  if (prev && prev.currency !== form.currency && contractState(repo, prev).ledger.transactions.length) {
    throw new LedgerError('Currency can’t change after the contract has been earned or paid');
  }
  if (prev && !['expected', 'confirmed'].includes(prev.status) && prev.netMinor !== net && contractState(repo, prev).ledger.earned) {
    throw new LedgerError('The amount is locked once earned. Record the payment; any difference is booked automatically.');
  }
  const status = prev?.status || (form.status === 'confirmed' ? 'confirmed' : 'expected');
  const workDays = form.workDays === '' || form.workDays == null ? null : Number(form.workDays);
  if (workDays != null && !(Number.isInteger(workDays) && workDays >= 0 && workDays <= 366)) throw new LedgerError('Working days must be a whole number');
  return repo.put('contracts', {
    ...(prev || {}), id: form.id,
    title: form.title.trim(), client: (form.client || '').trim(), status,
    probabilityPct: prob, startDate: form.startDate || null, endDate: form.endDate || null, workDays,
    expectedPayDate: form.expectedPayDate, grossMinor: gross, deductionsMinor: deductions, netMinor: net,
    currency: form.currency || 'MYR', depositAccountId: form.depositAccountId || null, notes: (form.notes || '').trim(),
    history: prev?.history || [{ status, at: new Date().toISOString(), note: 'Created' }]
  });
}

const withHistory = (c, status, note) => ({ ...c, status, history: [...(c.history || []), { status, at: new Date().toISOString(), note: note || '' }] });

async function earn(repo, c, date) {
  const recv = await receivableAccount(repo, c.currency);
  await saveTransaction(repo, {
    type: 'contract_earned', date, accountId: recv.id, amountMinor: c.netMinor, contractId: c.id,
    description: `${c.title}${c.client ? ` · ${c.client}` : ''}`, clientRequestId: globalThis.crypto.randomUUID()
  });
}

// Status changes (AR-6.1). `date` is when it happened.
export async function moveContract(repo, id, to, { date = todayISO(), reason = '' } = {}) {
  const c = repo.get('contracts', id);
  if (!c || !canMove(c.status, to)) throw new LedgerError(`Can’t change from ${CONTRACT_STATUS[c?.status] || '?'} to ${CONTRACT_STATUS[to]}`);
  if (!isValidDate(date)) throw new LedgerError('Choose a valid date');
  const { ledger, receivableId } = contractState(repo, c);
  if (to === 'received') throw new LedgerError('Use “Record payment” to mark it received');
  if (to === 'earned') await earn(repo, c, date);
  if (c.status === 'earned' && (to === 'confirmed' || to === 'expected')) {
    if (ledger.cleared) throw new LedgerError('Payments have already been recorded against this contract');
    for (const t of ledger.transactions.filter((x) => x.type === 'contract_earned')) await repo.remove('transactions', t.id, { reason: 'Undo earned' });
  }
  if (to === 'cancelled' && ledger.outstanding > 0) {
    await saveTransaction(repo, {
      type: 'contract_writeoff', date, accountId: receivableId, amountMinor: ledger.outstanding, toBaseMinor: ledger.outstandingBase,
      contractId: c.id, description: `Written off: ${c.title}`, clientRequestId: globalThis.crypto.randomUUID()
    });
  }
  return repo.put('contracts', withHistory(repo.get('contracts', id), to, reason));
}

// AR-6.3–6.5. amountMinor is what landed in the bank (bank currency). coveredMinor is how much of the
// contract (contract currency) it pays off; settle=true clears whatever is left.
export async function recordContractPayment(repo, id, { date, accountId, amountMinor, coveredMinor, settle = true, differenceCategoryId, clientRequestId }) {
  let c = repo.get('contracts', id);
  if (!c || c.status === 'cancelled' || c.status === 'received') throw new LedgerError('This contract can’t take payments');
  if (!isValidDate(date)) throw new LedgerError('Choose the date the money arrived');
  const bank = repo.get('accounts', accountId);
  if (!bank || bank.class !== 'asset' || bank.type === 'receivable') throw new LedgerError('Choose the account the money went into');
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new LedgerError('Enter the amount received');
  // Validate everything before writing, so a rejected payment can't leave the contract half-earned.
  const owedBefore = c.status === 'earned' ? contractState(repo, c).ledger.outstanding : c.netMinor;
  const wanted = settle ? owedBefore : (coveredMinor ?? (bank.currency === c.currency ? amountMinor : null));
  if (!wanted || wanted <= 0) throw new LedgerError(`Enter how much of the ${c.currency} amount this payment covers`);
  if (wanted > owedBefore) throw new LedgerError('That covers more than is still owed. Tick “settles the contract” instead.');
  if (bank.currency !== c.currency && !lookups(repo).toBase(1, bank.currency, date) ) throw new LedgerError(`No ${bank.currency} exchange rate for that date`);
  if (c.status !== 'earned') {
    await earn(repo, c, date); // AR-6.4: paid without being marked earned first
    c = await repo.put('contracts', withHistory(c, 'earned', 'Earned on payment'));
  }
  const { ledger, receivableId } = contractState(repo, c);
  const covered = settle ? ledger.outstanding : wanted;
  const toBaseMinor = covered === ledger.outstanding ? ledger.outstandingBase : share(ledger.outstandingBase, BigInt(covered), BigInt(ledger.outstanding));
  const rid = clientRequestId || globalThis.crypto.randomUUID();
  await saveTransaction(repo, {
    type: 'contract_receipt', date, accountId, toAccountId: receivableId, amountMinor, toAmountMinor: covered, toBaseMinor,
    differenceCategoryId, contractId: c.id, description: `Payment: ${c.title}`, clientRequestId: rid
  });
  if (covered === ledger.outstanding) return repo.put('contracts', withHistory(repo.get('contracts', id), 'received', 'Paid in full'));
  return repo.put('contracts', { ...repo.get('contracts', id), history: [...(c.history || []), { status: 'earned', at: new Date().toISOString(), note: 'Partial payment' }] });
}

export async function deleteContract(repo, id) {
  const c = repo.get('contracts', id);
  if (contractState(repo, c).ledger.transactions.length) throw new LedgerError('This contract has been earned or paid. Cancel it instead.');
  return repo.remove('contracts', id);
}

// Average monthly amount over the last `n` complete months that have any data (fallback when < 1 month).
function monthlyAverage(repo, month, pick, n = 6) {
  const { categories } = lookups(repo);
  const txs = repo.all('transactions');
  let total = 0;
  let monthsWithData = 0;
  for (let i = 1; i <= n; i++) {
    const m = addMonths(month, -i);
    let sum = 0;
    let any = false;
    for (const t of txs) {
      if (!isLive(t) || monthOf(t.date) !== m) continue;
      for (const p of t.postings) {
        const c = p.categoryId && categories.get(p.categoryId);
        if (c && c.kind === 'expense' && c.operating && pick(t, c)) { sum += p.baseAmountMinor; any = true; }
      }
    }
    if (any) { total += sum; monthsWithData++; }
  }
  return monthsWithData ? Math.round(total / monthsWithData) : null;
}

const budgetTotal = (repo, month, pick) => {
  const { categories } = lookups(repo);
  return repo.all('budgets').filter((b) => b.month === month && pick(categories.get(b.categoryId) || {})).reduce((s, b) => s + b.amountMinor, 0);
};

export function essentialMonthlyFor(repo, today = todayISO()) {
  const month = monthOf(today);
  return monthlyAverage(repo, month, (t, c) => c.essential && !t.contractId) ?? budgetTotal(repo, month, (c) => c.essential);
}

export function forecastInputs(repo, today = todayISO()) {
  const { accounts, toBase } = lookups(repo);
  const settings = repo.get('settings', 'settings');
  const month = monthOf(today);
  const toBaseNow = (minor, cur) => toBase(minor, cur, today)?.baseMinor ?? null;
  const contracts = repo.all('contracts').map((c) => {
    const { due } = contractState(repo, c);
    const dueBase = toBaseNow(due, c.currency);
    return { contract: c, dueBase: dueBase || 0, foreign: c.currency !== 'MYR', missingFx: due > 0 && dueBase == null };
  });
  const owed = balances(repo, today);
  const loans = repo.all('accounts').filter((a) => isLoan(a) && !a.archived).map((a) => {
    const terms = loanTermsFor(repo, a.id);
    const outstanding = -(owed.get(a.id) || 0);
    const p = terms && outstanding > 0 ? payoffProjection({ outstanding, terms, fromMonth: month }) : null;
    return { account: a, terms, outstanding, months: outstanding <= 0 ? 0 : p?.months ?? null };
  });
  const cardOwedBase = repo.all('accounts').filter((a) => a.type === 'credit_card' && !a.archived)
    .reduce((s, a) => s + Math.max(0, toBaseNow(-(owed.get(a.id) || 0), a.currency) || 0), 0);
  // Day-to-day = spending not already modelled by recurring templates or loan interest.
  // Contract write-offs and payment differences are bookkeeping, not cash spending.
  // Only bills from templates the forecast still projects are left out of the baseline; paused ones stay in.
  const projected = new Set(repo.all('recurringTemplates').filter((t) => t.active && t.forecastInclude !== false).map((t) => t.id));
  const variableHist = monthlyAverage(repo, month, (t, c) => !projected.has(t.recurringTemplateId) && !t.contractId && c.id !== 'cat-loan-interest');
  const templatedCats = new Set(repo.all('recurringTemplates').filter((t) => t.active).flatMap((t) => (t.transactionTemplate.lines || []).map((l) => l.categoryId)));
  const variableBudget = budgetTotal(repo, month, (c) => c.kind === 'expense' && !templatedCats.has(c.id) && c.id !== 'cat-loan-interest');
  const essentialHist = monthlyAverage(repo, month, (t, c) => c.essential && !t.contractId);
  const essentialBudget = budgetTotal(repo, month, (c) => c.essential);
  return {
    today, accounts, toBase: toBaseNow, contracts, loans, cardOwedBase,
    templates: repo.all('recurringTemplates'), transactions: repo.all('transactions'),
    openingCash: cashPosition(repo, today).total,
    variableMonthly: variableHist ?? variableBudget,
    variableSource: variableHist != null ? 'history' : variableBudget ? 'budget' : 'none',
    essentialMonthly: essentialHist ?? essentialBudget,
    essentialSource: essentialHist != null ? 'history' : essentialBudget ? 'budget' : 'none',
    adjustments: plannedCosts(repo),
    assumptions: settings.forecast
  };
}

// Goal cost-plan items with a date (baby check-ups, delivery, equipment…): what's still unpaid enters the forecast then.
export function plannedCosts(repo) {
  const out = [];
  for (const g of repo.all('goals')) {
    if (g.deleted || g.archived) continue;
    for (const i of g.costPlan || []) {
      const left = Math.max(0, (i.amountMinor || 0) - (i.actualMinor || 0));
      if (i.date && left > 0) out.push({ date: i.date, amount: left, label: `${g.name}: ${i.label}`, kind: 'planned', goalId: g.id });
    }
  }
  return out;
}

export function forecast(repo, scenario = 'base', { today = todayISO(), months = 12 } = {}) {
  return projectCashflow({ ...forecastInputs(repo, today), scenario, months });
}

export function runwayFor(repo, today = todayISO(), input = forecastInputs(repo, today)) {
  const noIncome = projectCashflow({ ...input, scenario: 'base', months: 60, includeContracts: false });
  return { ...runway({ availableCash: input.openingCash, essentialMonthly: input.essentialMonthly, noIncome }), input, noIncome };
}

export async function saveForecastAssumptions(repo, patch) {
  const s = repo.get('settings', 'settings');
  return repo.put('settings', { ...s, forecast: { ...s.forecast, ...patch } });
}

// Phase 06: goals ---------------------------------------------------------------

export function goalsState(repo, today = todayISO(), { sheet = netWorthAt(repo, today), essentialMonthly: em } = {}) {
  const { accounts, toBase } = lookups(repo);
  const accountValues = new Map(sheet.items.map((i) => [i.account.id, i.native]));
  const toBaseNow = (m, c) => toBase(m, c, today)?.baseMinor ?? null;
  const essentialMonthly = em ?? burnFor(repo, today).total; // D2: emergency fund sized on monthly burn
  // An auto-sized emergency fund uses the same survival spending as the emergency reserve, so the two agree.
  let proj = null;
  const emergencyTargetFor = (n) => spentOver(proj ||= reserveProjection(repo, today), n);
  const overview = goalsOverview({
    goals: repo.all('goals'), allocations: repo.all('goalAllocations'), accounts, accountValues, toBase: toBaseNow, today, essentialMonthly, emergencyTargetFor
  });
  return { ...overview, accountValues, free: freeToAllocate({ accounts, accountValues, byAccount: overview.byAccount, toBase: toBaseNow }), essentialMonthly };
}

export async function saveGoal(repo, form) {
  if (!form.name?.trim()) throw new LedgerError('Name the goal');
  if (!GOAL_TYPES[form.type]) throw new LedgerError('Choose a goal type');
  const costPlan = (form.costPlan || []).filter((i) => i.label?.trim()).map((i) => ({
    label: i.label.trim(), amountMinor: i.amountMinor || 0,
    ...(i.actualMinor ? { actualMinor: i.actualMinor } : {}), ...(i.date ? { date: i.date } : {})
  }));
  if (costPlan.some((i) => !Number.isSafeInteger(i.amountMinor) || i.amountMinor < 0 || (i.actualMinor != null && (!Number.isSafeInteger(i.actualMinor) || i.actualMinor < 0)))) throw new LedgerError('Cost plan amounts must be zero or more');
  if (costPlan.some((i) => i.date && !isValidDate(i.date))) throw new LedgerError('Check the cost plan dates');
  const planTotal = costPlan.reduce((s, i) => s + i.amountMinor, 0);
  const autoEmergency = form.type === 'emergency' && form.targetMonthsOfExpenses && !form.targetMinor;
  // A cost plan with amounts still unknown (zero) is allowed: fill them in later. Long-term savings needs no target.
  if (!autoEmergency && form.type !== 'investment' && !costPlan.length && (!Number.isSafeInteger(form.targetMinor) || form.targetMinor <= 0)) throw new LedgerError('Enter a target amount, or a cost plan');
  if (form.targetDate && !isValidDate(form.targetDate)) throw new LedgerError('Choose a valid target date');
  if (form.plannedMonthlyMinor != null && form.plannedMonthlyMinor < 0) throw new LedgerError('Monthly plan can’t be negative');
  if (form.savedManualMinor != null && (!Number.isSafeInteger(form.savedManualMinor) || form.savedManualMinor < 0)) throw new LedgerError('Saved amount can’t be negative');
  const prev = form.id ? repo.get('goals', form.id) : null;
  return repo.put('goals', {
    ...(prev || {}), id: form.id, name: form.name.trim(), type: form.type,
    costPlan, targetMinor: autoEmergency ? 0 : planTotal || form.targetMinor || 0, targetMonthsOfExpenses: form.type === 'emergency' ? Number(form.targetMonthsOfExpenses) || 0 : 0,
    targetDate: form.targetDate || null, plannedMonthlyMinor: form.plannedMonthlyMinor || 0,
    savedManualMinor: form.savedManualMinor ?? prev?.savedManualMinor ?? 0,
    priority: form.priority ?? prev?.priority ?? repo.all('goals').length + 1, archived: prev?.archived ?? false
  });
}

// AR-8.3: an allocation can't exceed what's actually in the account (after other goals' earmarks).
// With transferFromAccountId, the money is moved first (AR-8.6), as one action.
export async function allocateToGoal(repo, { goalId, accountId, amountMinor, effectiveDate = todayISO(), note = '', transferFromAccountId }) {
  const goal = repo.get('goals', goalId);
  const account = repo.get('accounts', accountId);
  if (!goal || goal.deleted) throw new LedgerError('Goal not found');
  if (!account || account.class !== 'asset' || account.type === 'receivable') throw new LedgerError('Choose an account that holds the money');
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new LedgerError('Enter an amount');
  if (!isValidDate(effectiveDate)) throw new LedgerError('Choose a valid date');
  // Check everything first, so a rejected allocation can't leave a stray transfer behind.
  const st = goalsState(repo, effectiveDate > todayISO() ? effectiveDate : todayISO());
  const fmt = (m, c) => { const cur = lookups(repo).currencies.get(c) || { symbol: c, exponent: 2 }; return formatAmount(m, { symbol: cur.symbol, exponent: cur.exponent }); };
  if (transferFromAccountId) {
    const src = repo.get('accounts', transferFromAccountId);
    if (!src || src.id === accountId) throw new LedgerError('Choose a different account to move money from');
    if (src.currency !== account.currency) throw new LedgerError('Move money between accounts in the same currency');
    const srcFree = (st.accountValues.get(src.id) || 0) - (st.byAccount.get(src.id) || 0);
    if (amountMinor > srcFree) throw new LedgerError(`${src.name} has only ${fmt(Math.max(0, srcFree), src.currency)} that isn’t already set aside for a goal`);
  }
  const value = (st.accountValues.get(accountId) || 0) + (transferFromAccountId ? amountMinor : 0);
  // Count future-dated earmarks too: they'll claim this money later.
  const used = allocationTotals(repo.all('goalAllocations')).byAccount.get(accountId) || 0;
  if (used + amountMinor > value) {
    throw new LedgerError(`${account.name} has ${fmt(value - used, account.currency)} not yet set aside. Allocate less, or tick “move money in first”.`);
  }
  if (transferFromAccountId) {
    await saveTransaction(repo, {
      type: 'transfer', date: effectiveDate, accountId: transferFromAccountId, toAccountId: accountId, amountMinor,
      description: `Saving for ${goal.name}`, clientRequestId: globalThis.crypto.randomUUID()
    });
  }
  return repo.put('goalAllocations', { goalId, accountId, amountMinor, currency: account.currency, effectiveDate, note: note.trim() });
}


export async function releaseFromGoal(repo, { goalId, accountId, amountMinor, effectiveDate = todayISO(), note = '' }) {
  const account = repo.get('accounts', accountId);
  if (!account || !repo.get('goals', goalId)) throw new LedgerError('That goal or account no longer exists');
  const { byGoalAccount } = allocationTotals(repo.all('goalAllocations'), { asOf: effectiveDate });
  const current = byGoalAccount.get(`${goalId}|${accountId}`) || 0;
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new LedgerError('Enter an amount');
  if (amountMinor > current) throw new LedgerError('That’s more than is set aside in this account');
  return repo.put('goalAllocations', { goalId, accountId, amountMinor: -amountMinor, currency: account.currency, effectiveDate, note: note.trim() || 'Released' });
}

// AR-8.4: fix an over-allocated account on request, pro-rata or lowest priority first.
export async function resolveOverAllocation(repo, accountId, mode = 'prorata') {
  const st = goalsState(repo);
  const over = st.overAllocated.find((o) => o.account?.id === accountId);
  if (!over) return [];
  const { byGoalAccount } = allocationTotals(repo.all('goalAllocations'), { asOf: todayISO() });
  const holders = [...byGoalAccount].filter(([k, v]) => k.endsWith(`|${accountId}`) && v > 0)
    .map(([k, v]) => ({ goal: repo.get('goals', k.split('|')[0]), amount: v })).filter((x) => x.goal);
  let short = over.short;
  const releases = [];
  if (mode === 'priority') {
    holders.sort((a, b) => (b.goal?.priority ?? 0) - (a.goal?.priority ?? 0));
    for (const hd of holders) { if (short <= 0) break; const r = Math.min(short, hd.amount); releases.push([hd, r]); short -= r; }
  } else {
    const total = holders.reduce((s, x) => s + x.amount, 0);
    let left = short;
    for (const hd of holders) {
      const r = Math.min(hd.amount, left, Math.round((short * hd.amount) / total));
      releases.push([hd, r]);
      left -= r;
    }
    // Rounding leftovers go to whoever still has room, never beyond what a goal holds.
    for (const pair of releases) {
      if (left <= 0) break;
      const extra = Math.min(left, pair[0].amount - pair[1]);
      pair[1] += extra;
      left -= extra;
    }
  }
  const out = [];
  for (const [hd, r] of releases) if (r > 0) out.push(await releaseFromGoal(repo, { goalId: hd.goal.id, accountId, amountMinor: r, note: 'Balance fell below allocations' }));
  return out;
}

export async function deleteGoal(repo, id) {
  // Drop its earmarks too, so free-to-allocate goes back up.
  const allocs = repo.all('goalAllocations').filter((a) => a.goalId === id);
  if (allocs.length) await repo.putMany('goalAllocations', allocs.map((a) => ({ ...a, deleted: true })), { reason: 'Goal deleted' });
  return repo.remove('goals', id);
}

// Monthly fixed commitments (owner request, 2026-11-29): loans + fixed bills + budgets + savings plans.
export function commitmentsFor(repo, today = todayISO()) {
  const { accounts, categories, toBase } = lookups(repo);
  const owed = balances(repo, today);
  const loans = repo.all('accounts').filter((a) => isLoan(a)).map((a) => ({ account: a, terms: loanTermsFor(repo, a.id), outstanding: -(owed.get(a.id) || 0) }));
  return monthlyCommitments({
    templates: repo.all('recurringTemplates'), loans,
    budgets: repo.all('budgets').filter((b) => b.month === monthOf(today)),
    goals: repo.all('goals'), accounts, categories, today,
    toBase: (m, c) => toBase(m, c, today)?.baseMinor ?? null
  });
}

// Personal position (PERSONALIZATION.md §2): burn, reserve, runway table, work status, 12-month figures, debt ratios.
export function essentialVariableFor(repo, today = todayISO()) {
  const month = monthOf(today);
  const active = repo.all('recurringTemplates').filter((t) => t.active && t.forecastInclude !== false);
  const projected = new Set(active.map((t) => t.id));
  // Only bills that already run count as bills; future plans and one-offs don't replace a budget.
  const current = active.filter((t) => t.schedule?.count !== 1 && !(t.schedule?.startDate > today));
  const templatedCats = new Set(current.flatMap((t) => (t.transactionTemplate.lines || []).map((l) => l.categoryId)));
  // Essential day-to-day = essential spending not already a bill or a loan.
  const hist = monthlyAverage(repo, month, (t, c) => c.essential && !projected.has(t.recurringTemplateId) && !t.contractId && c.id !== 'cat-loan-interest');
  return hist ?? budgetTotal(repo, month, (c) => c.essential && !templatedCats.has(c.id) && c.id !== 'cat-loan-interest');
}

export function burnFor(repo, today = todayISO(), commitments = commitmentsFor(repo, today)) {
  return monthlyBurn({ commitments, essentialVariable: essentialVariableFor(repo, today) });
}

// Survival spending with no contract (loans, bills, essentials), baby-plan costs left out: what the emergency reserve covers.
function reserveProjection(repo, today, input = forecastInputs(repo, today), burn = burnFor(repo, today)) {
  return projectCashflow({ ...input, variableMonthly: burn.essentialVariable, scenario: 'base', months: 60, includeContracts: false, adjustments: [] });
}

export function positionFor(repo, today = todayISO(), { extra = [] } = {}) {
  const settings = repo.get('settings', 'settings');
  const { categories, toBase } = lookups(repo);
  const commitments = commitmentsFor(repo, today);
  const burn = burnFor(repo, today, commitments);
  const sheet = netWorthAt(repo, today);
  const cash = cashPosition(repo, today);
  const tier = (n) => sheet.items.filter((i) => !i.account.archived && liquidityTier(i.account) === n && i.base != null).reduce((s, i) => s + i.base, 0);
  const goals = goalsState(repo, today, { sheet, essentialMonthly: burn.total });
  const baby = goals.rows.find((r) => r.goal.type === 'baby' && !r.goal.archived);
  // `extra`: what-if spending, added on top of everything else.
  const base = forecastInputs(repo, today);
  const input = extra.length ? { ...base, adjustments: [...base.adjustments, ...extra] } : base;
  const r = runwayFor(repo, today, input);
  const noIncome = r.noIncome;
  // Survival budget: loans + fixed bills + essential day-to-day only; no discretionary spending.
  const survivalInput = { ...input, variableMonthly: burn.essentialVariable, scenario: 'base', months: 60, includeContracts: false };
  const survival = projectCashflow(survivalInput);
  const survivalRunway = runway({ availableCash: input.openingCash, essentialMonthly: burn.total, noIncome: survival });
  const minMonths = settings.reserve?.minMonths ?? 3;
  const targetMonths = settings.reserve?.targetMonths ?? 6;
  // Emergency reserve: survival spending only, baby-plan costs left out (the baby fund is separate),
  // and money earmarked for non-emergency goals isn't emergency cash.
  const reserveProj = projectCashflow({ ...survivalInput, adjustments: extra });
  const earmarked = goals.rows.filter((g) => g.goal.type !== 'emergency' && !g.goal.archived)
    .reduce((s, g) => s + g.perAccount.filter((pa) => pa.account?.liquid && !pa.short).reduce((t, pa) => t + pa.base, 0), 0);
  // Once income is being split, emergency cash is what's set aside in the emergency fund, not all spare cash:
  // the rest is living money until the next payment, or free to spend.
  const planned = settings.allocation?.enabled;
  const emergencyCovered = goals.rows.filter((g) => g.goal.type === 'emergency' && !g.goal.archived).reduce((s, g) => s + g.covered, 0);
  const reserve = signOffReserve({
    cash: input.openingCash - extra.filter((x) => x.date <= today && !x.monthly).reduce((s, x) => s + x.amount, 0),
    earmarked, minMonths, targetMonths, needMin: spentOver(reserveProj, minMonths), needTarget: spentOver(reserveProj, targetMonths),
    emergencyCash: planned ? emergencyCovered : undefined
  });
  const spendPerMonth = Math.round(spentOver(noIncome, targetMonths) / targetMonths);
  const survivalPerMonth = Math.round(spentOver(survival, targetMonths) / targetMonths);
  const simulator = [1, 3, 6, 9, 12].map((n) => signOffScenario({ normal: noIncome, survival, months: n, minMonths }));
  const months = periodMonths('last_12', today);
  const t12 = trailing12({ monthsData: cashflowByMonth(repo.all('transactions'), categories, months) });
  const ratios = debtRatios({ totalOwed: sheet.liabilities, totalAssets: sheet.assets, monthlyInstalments: burn.loans, avgMonthlyIncome: t12.avgMonthlyIncome });
  return {
    today, commitments, burn, cash, reserve, spendPerMonth, survivalPerMonth, runway: r, survival, survivalRunway, simulator,
    noIncomeTable: noIncomeTable(noIncome), work: workStatus(repo.all('contracts'), today),
    tiers: { 1: tier(1), 2: tier(2), 3: tier(3) }, sheet, goals, baby, trailing: t12, ratios, toBase
  };
}

export async function saveReserveSettings(repo, { minMonths, targetMonths }) {
  const min = Math.max(1, Math.min(24, Number(minMonths) || 3));
  const target = Math.max(min, Math.min(24, Number(targetMonths) || 6));
  const s = repo.get('settings', 'settings');
  return repo.put('settings', { ...s, reserve: { minMonths: min, targetMonths: target } });
}

// A future cost the forecast should know about, without recording a transaction now (e.g. baby costs from May 2027).
export async function planFutureCost(repo, { name, categoryId, accountId, amountMinor, startDate, monthly = false }) {
  if (!name?.trim()) throw new LedgerError('Name the cost, e.g. “Baby monthly costs”');
  if (!repo.get('categories', categoryId)) throw new LedgerError('Choose a category');
  if (!repo.get('accounts', accountId)) throw new LedgerError('Choose the account it will be paid from');
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new LedgerError('Enter an amount');
  if (!isValidDate(startDate)) throw new LedgerError('Choose when it starts');
  return saveTemplate(repo, {
    name, entry: { type: 'expense', accountId, lines: [{ categoryId, amountMinor }], description: name.trim() },
    schedule: { freq: 'monthly', interval: 1, dayOfMonth: Number(startDate.slice(8, 10)), startDate, ...(monthly ? {} : { count: 1 }) }
  });
}

// Property equity: market value minus the loans secured on it (PERSONALIZATION.md §3).
export function propertyEquity(repo, today = todayISO(), sheet = netWorthAt(repo, today)) {
  const byId = new Map(sheet.items.map((i) => [i.account.id, i]));
  return sheet.items.filter((i) => i.account.type === 'property' && !i.account.archived).map((i) => {
    const loans = sheet.items.filter((l) => l.account.linkedAssetAccountId === i.account.id && !l.account.archived);
    const owed = loans.reduce((s, l) => s + (l.base || 0), 0);
    return { property: i.account, value: i.base || 0, loans: loans.map((l) => ({ account: l.account, owed: l.base || 0 })), owed, equity: (i.base || 0) - owed, ltv: i.base > 0 ? owed / i.base : null, latest: byId.get(i.account.id)?.latest };
  });
}

// Interest and principal paid on loans this year (AR-4.2 split).
export function debtPaidThisYear(repo, today = todayISO()) {
  const year = today.slice(0, 4);
  let interest = 0;
  let principal = 0;
  for (const t of repo.all('transactions')) {
    if (!isLive(t) || t.type !== 'loan_payment' || !t.date.startsWith(year)) continue;
    for (const p of t.postings) {
      if (p.categoryId === 'cat-loan-interest') interest += p.baseAmountMinor;
      else if (p.accountId && p.accountId === t.entry?.toAccountId) principal += p.baseAmountMinor;
    }
  }
  return { interest, principal };
}

// Commitments page: each commitment with this month's status (paid / due / spent so far).
// What left the paying account (MYR base), splits and loan interest included.
const paidAmount = (t) => t.postings.filter((p) => p.amountMinor < 0).reduce((s, p) => s + Math.abs(p.baseAmountMinor || 0), 0);

export function commitmentsStatus(repo, today = todayISO(), c = commitmentsFor(repo, today)) {
  const { accounts, toBase } = lookups(repo);
  const month = monthOf(today);
  const txs = repo.all('transactions').filter((t) => isLive(t) && monthOf(t.date) === month);
  const { categories } = lookups(repo);
  const occurrenceBase = (t) => {
    const e = t.transactionTemplate;
    const acc = accounts.get(e.accountId);
    const native = e.amountMinor ?? (e.lines || []).reduce((s, l) => s + (l.amountMinor || 0), 0);
    return toBase(native, acc?.currency || 'MYR', today)?.baseMinor ?? 0;
  };
  const summary = monthlySummary(repo.all('transactions'), categories, month);
  const allocs = repo.all('goalAllocations').filter((a) => !a.deleted && monthOf(a.effectiveDate) === month);
  const templates = new Map(repo.all('recurringTemplates').map((t) => [t.id, t]));
  const items = [];
  for (const g of c.groups) {
    for (const i of g.items) {
      const it = { ...i, kind: g.kind, state: null, paid: 0, dueDate: null };
      if (i.source.type === 'loan') {
        const terms = loanTermsFor(repo, i.source.id);
        const pays = txs.filter((t) => t.type === 'loan_payment' && t.entry?.toAccountId === i.source.id);
        it.paid = pays.reduce((s, t) => s + paidAmount(t), 0);
        it.dueDate = terms?.paymentDay ? dayInMonth(month, terms.paymentDay) : null;
        it.dueDay = terms?.paymentDay || null;
        it.nextDue = it.dueDate ? (it.dueDate >= today ? it.dueDate : dayInMonth(addMonths(month, 1), terms.paymentDay)) : null;
        it.state = it.paid > 0 ? 'paid' : it.dueDate && it.dueDate < today ? 'overdue' : 'due';
      } else if (i.source.type === 'template') {
        const t = templates.get(i.source.id);
        // Skipped dates don't count; amounts are the real bill per occurrence (yearly bills in full when due).
        const dates = t ? occurrences(t.schedule, `${month}-01`, dayInMonth(month, 31)).filter((d) => !(t.skippedDates || []).includes(d)) : [];
        const confirmed = t ? txs.filter((x) => x.recurringTemplateId === t.id && dates.includes(x.recurringDueDate)) : [];
        const done = dates.filter((d) => confirmed.some((x) => x.recurringDueDate === d));
        const each = t ? occurrenceBase(t) : 0;
        it.dueDate = dates.find((d) => !done.includes(d)) || dates[0] || null;
        it.state = !dates.length ? 'none' : done.length === dates.length ? 'paid' : it.dueDate < today ? 'overdue' : 'due';
        it.paid = confirmed.reduce((sum, x) => sum + paidAmount(x), 0); // the amount actually confirmed, not the template's
        it.toPay = (dates.length - done.length) * each;
        it.template = t;
        if (t) {
          // Fixed bills: just when they fall due (a day each month, or the next date for yearly ones).
          it.nextDue = occurrences(t.schedule, today, dayInMonth(addMonths(month, 13), 31)).find((d) => !(t.skippedDates || []).includes(d)) || null;
          if ((t.schedule.freq || 'monthly') === 'monthly' && (t.schedule.interval || 1) === 1) it.dueDay = t.schedule.dayOfMonth || Number(t.schedule.startDate.slice(8, 10));
        }
      } else if (i.source.type === 'budget') {
        it.paid = summary.byCategory.get(i.source.id) || 0; // spent so far
        it.state = it.paid > i.amount ? 'over' : 'budget';
      } else if (i.source.type === 'goal') {
        it.paid = allocs.filter((a) => a.goalId === i.source.id).reduce((s, a) => s + a.amountMinor, 0);
        it.state = it.paid >= i.amount ? 'paid' : 'due';
      }
      items.push(it);
    }
  }
  const payable = items.filter((i) => ['loan', 'template'].includes(i.source.type) && i.state !== 'none');
  return {
    ...c, items,
    paidCount: payable.filter((i) => i.state === 'paid').length,
    paidTotal: payable.reduce((s, i) => s + i.paid, 0),
    payableCount: payable.length,
    stillToPay: payable.filter((i) => i.state !== 'paid').reduce((s, i) => s + (i.toPay ?? i.amount), 0)
  };
}

// One tap: pay every unpaid loan and bill (or only loans, only: 'loan'; only bills, only: 'template') this month from one account, at the planned amounts.
// Items in another currency than that account are left for the owner to pay one by one.
export function payAllPlan(repo, accountId, today = todayISO(), { only = null } = {}) {
  const acc = repo.get('accounts', accountId);
  const month = monthOf(today);
  const entries = [];
  const skipped = [];
  let total = 0;
  for (const i of commitmentsStatus(repo, today).items) {
    if (!(i.state === 'due' || i.state === 'overdue') || !['loan', 'template'].includes(i.source.type) || (only && i.source.type !== only)) continue;
    if (i.source.type === 'loan') {
      const loan = repo.get('accounts', i.source.id);
      const terms = loanTermsFor(repo, i.source.id);
      if (!terms?.instalmentMinor || loan?.currency !== acc?.currency) { skipped.push(i.label); continue; }
      entries.push({ type: 'loan_payment', date: today, accountId, toAccountId: loan.id, amountMinor: terms.instalmentMinor, interestMinor: suggestLoanInterest(repo, loan.id, today) });
      total += i.amount;
    } else {
      const t = i.template;
      const e = t?.transactionTemplate;
      if (!e || repo.get('accounts', e.accountId)?.currency !== acc?.currency || e.toAccountId === accountId) { skipped.push(i.label); continue; }
      const done = new Set(repo.all('transactions').filter((x) => isLive(x) && x.recurringTemplateId === t.id).map((x) => x.recurringDueDate));
      for (const d of occurrences(t.schedule, `${month}-01`, dayInMonth(month, 31)).filter((d) => !(t.skippedDates || []).includes(d) && !done.has(d))) {
        entries.push({ ...e, date: d < today ? d : today, accountId, recurringTemplateId: t.id, recurringDueDate: d });
      }
      total += i.toPay;
    }
  }
  return { entries, skipped, total, count: entries.length };
}

export async function payAllCommitments(repo, accountId, today = todayISO(), opts = {}) {
  if (!repo.get('accounts', accountId)) throw new LedgerError('Choose the account to pay from');
  const plan = payAllPlan(repo, accountId, today, opts);
  const failed = [];
  for (const e of plan.entries) {
    try { await saveTransaction(repo, { ...e, clientRequestId: globalThis.crypto.randomUUID() }); } catch (err) { failed.push(err.message); }
  }
  return { paid: plan.entries.length - failed.length, failed, skipped: plan.skipped, total: plan.total };
}

export async function setLoanInstalment(repo, accountId, instalmentMinor) {
  if (!Number.isSafeInteger(instalmentMinor) || instalmentMinor < 0) throw new LedgerError('Enter the monthly instalment');
  return saveLoanTerms(repo, accountId, { ...(loanTermsFor(repo, accountId) || {}), instalmentMinor });
}

// Change a recurring bill's amount (single-line bills; split bills are edited from Recurring).
export async function setTemplateAmount(repo, templateId, amountMinor) {
  const t = repo.get('recurringTemplates', templateId);
  if (!t) throw new LedgerError('Bill not found');
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new LedgerError('Enter an amount');
  const e = t.transactionTemplate;
  if ((e.lines || []).length > 1) throw new LedgerError('This bill is split across categories. Edit it under Recurring.');
  const entry = e.lines ? { ...e, lines: [{ ...e.lines[0], amountMinor }] } : { ...e, amountMinor };
  return saveTemplate(repo, { ...t, entry });
}

// "Saved so far" typed by the owner: the part not earmarked in an account is kept on the goal.
export async function setGoalSaved(repo, goalId, totalMinor) {
  const g = repo.get('goals', goalId);
  if (!g) throw new LedgerError('Goal not found');
  if (!Number.isSafeInteger(totalMinor) || totalMinor < 0) throw new LedgerError('Enter how much you’ve saved');
  const r = goalsState(repo).rows.find((x) => x.goal.id === goalId);
  const inAccounts = (r?.covered || 0) - (r?.manual || 0);
  if (totalMinor < inAccounts) throw new LedgerError('More than that is set aside in your accounts. Release some below first.');
  return saveGoal(repo, { ...g, savedManualMinor: totalMinor - inAccounts });
}

export async function setGoalPlan(repo, goalId, plannedMonthlyMinor) {
  const g = repo.get('goals', goalId);
  if (!g) throw new LedgerError('Goal not found');
  return saveGoal(repo, { ...g, plannedMonthlyMinor });
}

// Monthly review (owner request G): is my position getting better or worse?
export function monthlyReview(repo, month, today = todayISO()) {
  const { categories } = lookups(repo);
  const startDate = dayInMonth(addMonths(month, -1), 31); // end of the month before
  const endDate = dayInMonth(month, 31) < today ? dayInMonth(month, 31) : today;
  const summary = monthlySummary(repo.all('transactions'), categories, month);
  // Compare only accounts that already existed at the start of the month: adding an account (its opening
  // balance or first valuation) isn't money gained.
  const firstSeen = new Map();
  const seen = (id, d) => { if (id && (!firstSeen.has(id) || d < firstSeen.get(id))) firstSeen.set(id, d); };
  for (const t of repo.all('transactions')) if (isLive(t)) for (const p of t.postings) seen(p.accountId, t.date);
  for (const v of repo.all('valuations')) if (!v.deleted) seen(v.accountId, v.date);
  const existed = (acc) => firstSeen.has(acc.id) && firstSeen.get(acc.id) <= startDate;
  const INVEST = ['brokerage', 'crypto_wallet', 'fixed_deposit', 'epf', 'epf_flexible'];
  const totals = (asOf) => {
    const t = { cash: 0, owed: 0, owned: 0, invest: 0 };
    for (const i of netWorthAt(repo, asOf).items) {
      if (i.base == null || i.account.type === 'receivable' || !existed(i.account)) continue;
      if (i.account.class === 'liability') { t.owed += i.base; continue; }
      t.owned += i.base;
      if (i.account.liquid && !i.account.archived) t.cash += i.base;
      if (INVEST.includes(i.account.type)) t.invest += i.base;
    }
    return t;
  };
  const a = totals(startDate);
  const b = totals(endDate);
  const cashStart = a.cash;
  const cashEnd = cashPosition(repo, endDate).total;
  const goals = goalsState(repo, today);
  const baby = goals.rows.find((r) => r.goal.type === 'baby' && !r.goal.archived);
  const babyAdded = baby ? repo.all('goalAllocations').filter((x) => !x.deleted && x.goalId === baby.goal.id && monthOf(x.effectiveDate) === month).reduce((s, x) => s + x.amountMinor, 0) : 0;
  const contractIncome = repo.all('transactions').filter((t) => isLive(t) && t.type === 'contract_receipt' && monthOf(t.date) === month).length > 0;
  const cashChange = b.cash - a.cash;
  const netWorthChange = (b.owned - b.owed) - (a.owned - a.owed);
  const trend = cashChange >= 0 && netWorthChange >= 0 && (cashChange > 0 || netWorthChange > 0) ? 'better' : cashChange < 0 && netWorthChange < 0 ? 'worse' : 'steady';
  return {
    month, income: summary.income, expenses: summary.expenses, cashStart, cashEnd, cashChange,
    debtReduced: a.owed - b.owed, investChange: b.invest - a.invest, netWorthChange,
    baby, babyAdded, contractIncome, trend
  };
}

// Big bills and planned costs in the next N days (for the review): no loans or day-to-day, those are routine.
export function upcomingLarge(repo, today = todayISO(), { days = 60, minMinor = 100_000 } = {}) {
  const to = addDays(today, days);
  return forecast(repo, 'base', { today, months: 3 }).lines
    .filter((l) => ['fixed', 'planned'].includes(l.kind) && l.amount <= -minMinor && l.date && l.date >= today && l.date <= to)
    .sort((x, y) => x.date.localeCompare(y.date));
}

// Splitting income (owner plan, 2026-12-03) ---------------------------------------
// A split earmarks money for goals; it never moves or spends money unless the owner moves a line to another account.

export const planSettings = (repo) => ({ ...DEFAULT_PLAN, ...repo.get('settings', 'settings').allocation });

export async function savePlanSettings(repo, { defaultGapMonths, investPct }) {
  const s = repo.get('settings', 'settings');
  const gap = Math.max(1, Math.min(12, Math.round(Number(defaultGapMonths)) || DEFAULT_PLAN.defaultGapMonths));
  const pct = Math.max(0, Math.min(100, Math.round(Number(investPct))));
  if (!Number.isFinite(pct)) throw new LedgerError('Enter a share between 0 and 100');
  return repo.put('settings', { ...s, allocation: { ...s.allocation, defaultGapMonths: gap, investPct: pct } });
}

// What landed in a liquid MYR account: the part a split can work with.
export function receivedInto(repo, t) {
  const e = t.entry || {};
  const account = repo.get('accounts', e.accountId);
  const p = t.postings.find((x) => x.accountId === e.accountId && x.amountMinor > 0);
  if (!account || !account.liquid || account.currency !== 'MYR' || !p) return null;
  return { account, amountMinor: p.amountMinor };
}

// Payments from the last two months not split yet (small income like interest is left out).
export function incomeToSplit(repo, today = todayISO(), { days = 60, minMinor = 100_000 } = {}) {
  const split = new Set(repo.all('incomePlans').map((x) => x.txId).filter(Boolean));
  const from = addDays(today, -days);
  return repo.all('transactions')
    .filter((t) => isLive(t) && ['income', 'contract_receipt'].includes(t.type) && t.date >= from && t.date <= today && !split.has(t.id))
    .map((t) => ({ tx: t, ...receivedInto(repo, t) }))
    .filter((x) => x.account && x.amountMinor >= minMinor)
    .sort((a, b) => b.tx.date.localeCompare(a.tx.date));
}

/*
 Everything a split is decided from, as of today. `amount`: the payment being split, already in the account.
 `excludePlan`: when editing, that split's own earmarks count as not made yet, so its lines can be decided again.
*/
export function splitContext(repo, today = todayISO(), { p = positionFor(repo, today), amount = 0, excludePlan = null } = {}) {
  const plan = planSettings(repo);
  const input = p.runway.input;
  const gap = gapUntilNextPay(input.contracts, today, plan.defaultGapMonths);
  // Normal spending until the next payment, baby-plan costs left out (the baby fund pays those).
  const living = projectCashflow({ ...input, adjustments: [], scenario: 'base', months: 60, includeContracts: false });
  const gapNeed = spentOver(living, gap.months);
  const ownLines = (excludePlan?.lines || []).filter((l) => EARMARK_KEYS.includes(l.key));
  const own = (key, goalId) => ownLines.filter((l) => l.key === key && (!goalId || l.goalId === goalId)).reduce((s, l) => s + l.amountMinor, 0);
  const rows = p.goals.rows.filter((r) => !r.goal.archived);
  const emergencyRows = rows.filter((r) => r.goal.type === 'emergency');
  const freeNow = p.goals.free + own('emergency') + own('baby') + own('sinking') + own('invest');
  const b = p.baby;
  const investRow = rows.find((r) => r.goal.type === 'investment');
  return {
    plan, gap, gapNeed, freeNow, freeBefore: freeNow - amount, cash: p.cash.total,
    emergency: {
      current: emergencyRows.reduce((s, r) => s + r.covered, 0) - own('emergency'),
      minimum: p.reserve.minimum, target: p.reserve.target, minMonths: p.reserve.minMonths, targetMonths: p.reserve.targetMonths,
      goalId: emergencyRows[0]?.goal.id || null
    },
    baby: b ? { goalId: b.goal.id, name: b.goal.name, remaining: b.remaining + own('baby', b.goal.id), monthsToDue: monthsUntil(today, b.goal.targetDate), target: b.target, funded: b.funded - own('baby', b.goal.id) } : null,
    sinking: rows.filter((r) => r.goal.type === 'sinking').map((r) => ({
      goalId: r.goal.id, name: r.goal.name, remaining: r.remaining + own('sinking', r.goal.id), monthsToDue: monthsUntil(today, r.due), due: r.due, target: r.target, funded: r.funded - own('sinking', r.goal.id)
    })),
    invest: { goalId: investRow?.goal.id || null, name: investRow?.goal.name || GOAL_TYPES.investment, funded: (investRow?.funded || 0) - own('invest') }
  };
}

export function recommendFor(c, amount) {
  return recommendSplit({ amount, freeBefore: c.freeBefore, gapNeed: c.gapNeed, gapMonths: c.gap.months, emergency: c.emergency, baby: c.baby, sinking: c.sinking, investPct: c.plan.investPct })
    .map((l) => ({ ...l, goalId: l.goalId || (l.key === 'emergency' ? c.emergency.goalId : l.key === 'invest' ? c.invest.goalId : null) }));
}

function checkLines(lines, total) {
  const clean = lines.map((l) => ({ key: l.key, goalId: l.goalId || null, amountMinor: l.amountMinor || 0, recommendedMinor: l.recommendedMinor ?? null }));
  if (clean.some((l) => !['living', 'free', ...EARMARK_KEYS].includes(l.key))) throw new LedgerError('Unknown part of the split');
  if (clean.some((l) => !Number.isSafeInteger(l.amountMinor) || l.amountMinor < 0)) throw new LedgerError('Amounts must be zero or more');
  if (clean.reduce((s, l) => s + l.amountMinor, 0) > total) throw new LedgerError('The split adds up to more than the payment');
  // Baby and sinking lines always come from an existing goal.
  if (clean.some((l) => ['baby', 'sinking'].includes(l.key) && l.amountMinor > 0 && !l.goalId)) throw new LedgerError('That goal no longer exists');
  return clean;
}

const roomIn = (repo, accountId) => {
  const st = goalsState(repo);
  return (st.accountValues.get(accountId) || 0) - (allocationTotals(repo.all('goalAllocations')).byAccount.get(accountId) || 0);
};
const myr = (repo, m) => formatAmount(m, { symbol: lookups(repo).currencies.get('MYR')?.symbol || 'RM', exponent: 2 });

// Emergency fund and long-term savings are created the first time a split needs them.
async function ensureGoal(repo, key) {
  if (key === 'emergency') {
    const existing = repo.all('goals').find((g) => g.type === 'emergency' && !g.archived);
    return existing || saveGoal(repo, { name: GOAL_TYPES.emergency, type: 'emergency', targetMonthsOfExpenses: planReserveMonths(repo), targetMinor: 0 });
  }
  if (key === 'invest') {
    const existing = repo.all('goals').find((g) => g.type === 'investment' && !g.archived);
    return existing || saveGoal(repo, { name: GOAL_TYPES.investment, type: 'investment', targetMinor: 0 });
  }
  throw new LedgerError('That goal no longer exists');
}
const planReserveMonths = (repo) => repo.get('settings', 'settings').reserve?.targetMonths ?? 6;

export async function saveIncomePlan(repo, { txId = null, date = todayISO(), accountId, amountMinor, lines }) {
  const account = repo.get('accounts', accountId);
  if (!account || !account.liquid) throw new LedgerError('Choose the account the money is in');
  if (account.currency !== 'MYR') throw new LedgerError('Splits work on ringgit accounts');
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new LedgerError('Enter the amount received');
  if (txId && repo.all('incomePlans').some((x) => x.txId === txId)) throw new LedgerError('This payment is already split. Open that split to change it.');
  const clean = checkLines(lines, amountMinor);
  const earmarks = clean.filter((l) => EARMARK_KEYS.includes(l.key) && l.amountMinor > 0);
  // Check the account has room first, so a split can't end up half-saved.
  const room = roomIn(repo, accountId);
  const need = earmarks.reduce((s, l) => s + l.amountMinor, 0);
  if (need > room) throw new LedgerError(`${account.name} has ${myr(repo, Math.max(0, room))} not yet set aside, less than the ${myr(repo, need)} this split sets aside`);
  for (const l of earmarks) {
    if (!l.goalId) l.goalId = (await ensureGoal(repo, l.key)).id;
    await allocateToGoal(repo, { goalId: l.goalId, accountId, amountMinor: l.amountMinor, note: 'Income split' });
  }
  const s = repo.get('settings', 'settings');
  if (!s.allocation?.enabled) await repo.put('settings', { ...s, allocation: { ...s.allocation, enabled: true } });
  return repo.put('incomePlans', { txId, date, accountId, amountMinor, lines: clean.map((l) => ({ ...l, accountId, done: false })) });
}

// Change the amounts of a split: only the earmarks move, never a transaction.
export async function updateIncomePlan(repo, id, amounts) {
  const plan = repo.get('incomePlans', id);
  if (!plan) throw new LedgerError('That split no longer exists');
  const next = checkLines(plan.lines.map((l, i) => ({ ...l, amountMinor: amounts[i] ?? l.amountMinor })), plan.amountMinor)
    .map((l, i) => ({ ...plan.lines[i], amountMinor: l.amountMinor }));
  const deltas = next.map((l, i) => (EARMARK_KEYS.includes(l.key) ? l.amountMinor - plan.lines[i].amountMinor : 0));
  // Room per account for the increases, after this split's own decreases are released.
  const need = new Map();
  next.forEach((l, i) => { need.set(l.accountId, (need.get(l.accountId) || 0) + deltas[i]); });
  for (const [accountId, n] of need) {
    if (n > 0 && n > roomIn(repo, accountId)) throw new LedgerError(`${repo.get('accounts', accountId)?.name || 'That account'} doesn’t have ${myr(repo, n)} more that isn’t set aside`);
  }
  const { byGoalAccount } = allocationTotals(repo.all('goalAllocations'));
  for (const [i, l] of next.entries()) {
    if (deltas[i] >= 0 || !l.goalId) continue;
    const held = byGoalAccount.get(`${l.goalId}|${l.accountId}`) || 0;
    const r = Math.min(-deltas[i], held);
    if (r > 0) await releaseFromGoal(repo, { goalId: l.goalId, accountId: l.accountId, amountMinor: r, note: 'Income split changed' });
  }
  for (const [i, l] of next.entries()) {
    if (deltas[i] <= 0) continue;
    if (!l.goalId) l.goalId = (await ensureGoal(repo, l.key)).id;
    await allocateToGoal(repo, { goalId: l.goalId, accountId: l.accountId, amountMinor: deltas[i], note: 'Income split changed' });
    l.done = false;
  }
  return repo.put('incomePlans', { ...plan, lines: next });
}

// Confirm a line is where it belongs. With toAccountId, the money is moved there first (a transfer between own accounts).
export async function completePlanLine(repo, id, index, { toAccountId } = {}) {
  const plan = repo.get('incomePlans', id);
  const l = plan?.lines[index];
  if (!l || !EARMARK_KEYS.includes(l.key) || !l.amountMinor) throw new LedgerError('Nothing to move for that line');
  let accountId = l.accountId;
  if (toAccountId && toAccountId !== l.accountId) {
    await releaseFromGoal(repo, { goalId: l.goalId, accountId: l.accountId, amountMinor: l.amountMinor, note: 'Moving to another account' });
    try {
      await allocateToGoal(repo, { goalId: l.goalId, accountId: toAccountId, amountMinor: l.amountMinor, transferFromAccountId: l.accountId, note: 'Income split' });
    } catch (e) {
      await allocateToGoal(repo, { goalId: l.goalId, accountId: l.accountId, amountMinor: l.amountMinor, note: 'Income split' });
      throw e;
    }
    accountId = toAccountId;
  }
  const lines = plan.lines.map((x, i) => (i === index ? { ...x, accountId, done: true } : x));
  return repo.put('incomePlans', { ...plan, lines });
}

// Undo a split: its earmarks go back to free cash; transactions are untouched.
export async function deleteIncomePlan(repo, id) {
  const plan = repo.get('incomePlans', id);
  if (!plan) return null;
  const { byGoalAccount } = allocationTotals(repo.all('goalAllocations'));
  for (const l of plan.lines) {
    if (!EARMARK_KEYS.includes(l.key) || !l.goalId || !l.amountMinor) continue;
    const k = `${l.goalId}|${l.accountId}`;
    const r = Math.min(l.amountMinor, byGoalAccount.get(k) || 0);
    if (r > 0 && repo.get('goals', l.goalId)) {
      await releaseFromGoal(repo, { goalId: l.goalId, accountId: l.accountId, amountMinor: r, note: 'Income split undone' });
      byGoalAccount.set(k, byGoalAccount.get(k) - r);
    }
  }
  return repo.remove('incomePlans', id);
}

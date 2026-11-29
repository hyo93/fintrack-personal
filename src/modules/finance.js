// Phase 03 services: accounts, transactions, recurring, budgets, FX, categories.
// Views call these; these call core (pure rules) + repo (encrypted storage).
import { buildPostings, validatePostings, isLive, isValidDate, LedgerError } from '../core/ledger.js';
import { accountBalances, availableCash } from '../core/balances.js';
import { makeToBase } from '../core/fx.js';
import { findPossibleDuplicates } from '../core/duplicates.js';
import { ACCOUNT_TYPES } from '../core/accounts.js';
import { todayISO } from '../core/dates.js';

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
    valuationMode: 'ledger',
    institution: form.institution?.trim() || '',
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
  const { id, clientRequestId, recurringTemplateId, recurringDueDate, description = '', notes = '', ...rest } = entry;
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
    recurringDueDate: prev?.recurringDueDate || recurringDueDate || null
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

export const deleteTransaction = (repo, id) => repo.remove('transactions', id);
export const undeleteTransaction = (repo, id) => repo.undelete('transactions', id);

export async function setVoid(repo, id, isVoid) {
  return repo.put('transactions', { ...repo.get('transactions', id), status: isVoid ? 'void' : 'posted' }, { action: 'void' });
}

// Recurring ---------------------------------------------------------------

export async function saveTemplate(repo, { id, name, entry, schedule, amountIsEstimate = false, active = true }) {
  const prev = id ? repo.get('recurringTemplates', id) : null;
  return repo.put('recurringTemplates', {
    ...(prev || {}), id, name: name.trim(), transactionTemplate: entry, schedule, amountIsEstimate,
    forecastInclude: true, active, skippedDates: prev?.skippedDates || []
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

export async function saveCategory(repo, { id, name, kind, parentId = null, essential = false, fixed = false }) {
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
    id, name: name.trim(), kind: prev?.kind || kind, parentId, essential, fixed
  });
}

export async function setCategoryArchived(repo, id, archived) {
  const c = repo.get('categories', id);
  if (c.system) throw new LedgerError('System categories can’t be archived');
  return repo.put('categories', { ...c, archived });
}

// Transactions: month list (UI_SPECIFICATION §3.4) and entry form (§3.3).
import { h, mount, icon, field, busy } from '../../components/dom.js';
import { toast } from '../../components/feedback.js';
import { parseAmount, toInputString, MoneyError } from '../../core/money.js';
import { todayISO, addDays, monthOf, weekdayLabel, formatDate } from '../../core/dates.js';
import { monthlySummary } from '../../core/summary.js';
import { TX_TYPES } from '../../core/ledger.js';
import { FREQUENCIES } from '../../core/recurring.js';
import {
  lookups, prepareTransaction, duplicatesFor, saveTransaction, deleteTransaction, undeleteTransaction,
  setVoid, saveTemplate, suggestLoanInterest, LedgerError
} from '../finance.js';
import { isLoan } from '../../core/accounts.js';
import { splitLink } from '../allocate/view.js';
import { money, monthNav, select, accountSelect, categoryOptions, emptyState, segmented, txRow, describeTx } from '../ui.js';

export function renderTransactions(main, ctx) {
  const [first] = ctx.params.path;
  if (first) return renderForm(main, ctx, first === 'new' ? null : first);
  return renderList(main, ctx);
}

// ---------------------------------------------------------------- list

function renderList(main, ctx) {
  const q = ctx.params.query;
  const month = q.get('month') || monthOf(todayISO());
  const lk = lookups(ctx.repo);
  const filters = { account: q.get('account') || '', type: q.get('type') || '', text: (q.get('q') || '').toLowerCase() };

  if (!lk.accounts.size) {
    return mount(main, emptyState({
      ic: 'wallet', title: 'Add an account first',
      body: 'Transactions move money in and out of accounts. Start with your main bank account or cash.',
      action: h('a', { class: 'btn btn-primary', href: '#/accounts/new' }, icon('plus'), 'Add account')
    }));
  }

  const go = (patch) => {
    const next = new URLSearchParams({ month, ...(filters.account && { account: filters.account }), ...(filters.type && { type: filters.type }), ...(filters.text && { q: filters.text }), ...patch });
    for (const [k, v] of [...next]) if (!v) next.delete(k);
    ctx.navigate(`#/transactions?${next}`);
  };

  const all = ctx.repo.all('transactions');
  const summary = monthlySummary(all, lk.categories, month);
  const rows = all
    .filter((t) => monthOf(t.date) === month)
    .filter((t) => !filters.account || t.postings.some((p) => p.accountId === filters.account))
    .filter((t) => !filters.type || t.type === filters.type)
    .filter((t) => {
      if (!filters.text) return true;
      const d = describeTx(t, lk);
      return `${d.title} ${d.subtitle} ${t.notes || ''}`.toLowerCase().includes(filters.text);
    })
    .sort((a, b) => (a.date === b.date ? (b.createdAt || '').localeCompare(a.createdAt || '') : b.date.localeCompare(a.date)));

  const byDay = new Map();
  for (const t of rows) {
    if (!byDay.has(t.date)) byDay.set(t.date, []);
    byDay.get(t.date).push(t);
  }

  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search', value: filters.text, 'aria-label': 'Search transactions' });
  search.addEventListener('change', () => go({ q: search.value.trim() }));
  const accFilter = accountSelect(lk.accounts, filters.account, { placeholder: 'All accounts', 'aria-label': 'Filter by account' });
  accFilter.addEventListener('change', () => go({ account: accFilter.value }));
  const typeFilter = select([['', 'All types'], ...Object.entries(TX_TYPES)], filters.type, { 'aria-label': 'Filter by type' });
  typeFilter.addEventListener('change', () => go({ type: typeFilter.value }));
  const filtered = filters.account || filters.type || filters.text;

  mount(main, h('div', { class: 'stack' },
    monthNav(month, (m) => go({ month: m })),
    h('dl', { class: 'summary-bar' },
      h('div', {}, h('dt', { text: 'Income' }), h('dd', { class: 'amount tone-positive', text: money(summary.income, 'MYR', lk.currencies) })),
      h('div', {}, h('dt', { text: 'Expenses' }), h('dd', { class: 'amount', text: money(summary.expenses, 'MYR', lk.currencies) })),
      h('div', {}, h('dt', { text: 'Net' }), h('dd', { class: `amount ${summary.net < 0 ? 'tone-negative' : ''}`, text: money(summary.net, 'MYR', lk.currencies) }))),
    h('div', { class: 'filters' }, search, accFilter, typeFilter),
    byDay.size
      ? h('div', { class: 'stack-sm' }, [...byDay].map(([date, list]) => h('section', { class: 'day' },
        h('h3', { class: 'day-label', text: weekdayLabel(date) }),
        h('ul', { class: 'list' }, list.map((t) => txRow(t, lk))))))
      : emptyState({
        title: filtered ? 'No matching transactions' : 'Nothing recorded this month',
        body: filtered ? 'Try clearing the filters.' : 'Add income, spending or a transfer to see it here.',
        action: filtered
          ? h('button', { class: 'btn btn-secondary', type: 'button', text: 'Clear filters', onClick: () => go({ account: '', type: '', q: '' }) })
          : h('a', { class: 'btn btn-primary', href: '#/transactions/new' }, icon('plus'), 'Add transaction')
      })));
}

// ---------------------------------------------------------------- form

const ENTRY_TYPES = [['expense', 'Expense'], ['income', 'Income'], ['transfer', 'Transfer'], ['debt', 'Pay debt']];
const isDebtType = (t) => t === 'card_payment' || t === 'loan_payment';
const LAST_ACCOUNT_KEY = 'fintrack.lastAccount';
const COMMON_CATEGORIES = {
  expense: ['cat-groceries', 'cat-food-dining', 'cat-transport', 'cat-utilities', 'cat-housing', 'cat-baby-children', 'cat-medical', 'cat-personal'],
  income: ['cat-offshore-contract-income', 'cat-salary', 'cat-allowances', 'cat-interest', 'cat-rental', 'cat-other-income']
};

function rememberAccount(id) {
  try { localStorage.setItem(LAST_ACCOUNT_KEY, id); } catch { /* storage may be blocked */ }
}
function lastAccount() {
  try { return localStorage.getItem(LAST_ACCOUNT_KEY); } catch { return null; }
}

function renderForm(main, ctx, id) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const q = ctx.params.query;
  const existing = id ? repo.get('transactions', id) : null;
  if (id && !existing) {
    return mount(main, emptyState({ title: 'Transaction not found', action: h('a', { class: 'btn btn-secondary', href: '#/transactions' }, 'Back to transactions') }));
  }
  if (!lk.accounts.size) return renderList(main, ctx);

  // Prefill: existing record, a recurring due item, or query hints.
  const template = q.get('template') ? repo.get('recurringTemplates', q.get('template')) : null;
  const base = existing?.entry || template?.transactionTemplate || {};
  const state = {
    type: base.type || (q.get('type') === 'debt' ? (isLoan(lk.accounts.get(q.get('to'))) ? 'loan_payment' : 'card_payment') : q.get('type')) || 'expense',
    date: existing?.date || q.get('due') || todayISO(),
    accountId: (existing && base.accountId) || [base.accountId, q.get('account'), lastAccount()].find(usable) || [...lk.accounts.values()].find((a) => !a.archived)?.id,
    toAccountId: base.toAccountId || q.get('to') || '',
    interest: base.interestMinor ?? null,
    interestTouched: base.interestMinor != null && Boolean(existing),
    amount: base.amountMinor != null ? Math.abs(base.amountMinor) : Number(q.get('amount')) > 0 ? Number(q.get('amount')) : null,
    toAmount: base.toAmountMinor ?? null,
    lines: (base.lines || []).map((l) => ({ ...l })),
    description: existing?.description ?? template?.transactionTemplate?.description ?? '',
    notes: existing?.notes || '',
    split: (base.lines || []).length > 1,
    repeat: q.get('repeat') === '1',
    freq: 'monthly',
    interval: 1,
    dupConfirmed: false
  };
  if (!state.lines.length) state.lines = [{ categoryId: '', amountMinor: state.amount }];
  if (!state.split && state.amount == null) state.amount = state.lines[0]?.amountMinor ?? null;
  const clientRequestId = globalThis.crypto.randomUUID(); // AR-9.1: one id per form opening
  function usable(accId) { return accId && lk.accounts.has(accId) && !lk.accounts.get(accId).archived; }
  const editable = !existing || ['expense', 'income', 'refund', 'transfer', 'card_payment', 'loan_payment'].includes(existing.type);
  const returnTo = q.get('return') || null;

  ctx.setTitle(existing ? 'Edit transaction' : template ? `Confirm: ${template.name}` : 'New transaction');

  if (!editable) return renderReadOnly(main, ctx, existing, lk);

  const form = h('form', { class: 'tx-form', novalidate: true });
  const errorBox = h('div', { class: 'form-error', role: 'alert' });

  const exp = (accId) => lk.currencies.get(lk.accounts.get(accId)?.currency)?.exponent ?? 2;
  const curOf = (accId) => lk.accounts.get(accId)?.currency || 'MYR';

  function draw() {
    const t = state.type;
    const isTransfer = t === 'transfer' || isDebtType(t);
    const debt = isDebtType(t);
    const catKind = t === 'income' ? 'income' : 'expense';
    const parts = [];

    if (!existing || existing.type !== 'refund') {
      parts.push(segmented(ENTRY_TYPES, t === 'refund' ? 'expense' : debt ? 'debt' : t, (v) => {
        if (v === 'debt') v = isLoan(lk.accounts.get(state.toAccountId)) ? 'loan_payment' : 'card_payment';
        const kind = v === 'income' ? 'income' : 'expense';
        // An expense category must not survive a switch to Income (and vice versa).
        for (const l of state.lines) if (l.categoryId && lk.categories.get(l.categoryId)?.kind !== kind) l.categoryId = '';
        state.type = v;
        state.dupConfirmed = false;
        state.dupWarning = false;
        draw();
      }, 'Transaction type'));
    }

    // Amount
    if (!state.split || isTransfer) {
      const amt = h('input', {
        class: 'input amount-input', inputmode: 'decimal', autocomplete: 'off', placeholder: '0.00',
        value: state.amount != null ? toInputString(state.amount, exp(state.accountId)) : '', 'aria-label': 'Amount'
      });
      amt.addEventListener('change', () => readAmount(amt.value, (v) => { state.amount = v; }, exp(state.accountId)));
      parts.push(h('div', { class: 'amount-field' }, h('span', { class: 'amount-currency', text: curOf(state.accountId) }), amt));
    }

    // Category
    if (!isTransfer) {
      if (state.split) parts.push(splitEditor(catKind));
      else parts.push(categoryPicker(catKind));
    }

    // Accounts
    const from = accountSelect(lk.accounts, state.accountId, { placeholder: 'Choose account' });
    from.addEventListener('change', () => {
      // Amounts are minor units: keep the typed value when the new account has different decimals (MYR 2, BTC 8).
      const before = exp(state.accountId);
      const after = exp(from.value);
      const rescale = (v) => (v == null ? v : after >= before ? v * 10 ** (after - before) : Math.round(v / 10 ** (before - after)));
      if (before !== after) {
        state.amount = rescale(state.amount);
        for (const l of state.lines) l.amountMinor = rescale(l.amountMinor);
      }
      state.accountId = from.value;
      rememberAccount(from.value);
      draw();
    });
    const fromLabel = isTransfer ? 'From' : t === 'income' ? 'Into account' : t === 'refund' ? 'Refunded to' : 'Paid from';
    parts.push(field({ label: fromLabel, input: from }).el);

    if (isTransfer) {
      const to = accountSelect(lk.accounts, state.toAccountId, {
        placeholder: debt ? 'Choose card or loan' : 'Choose account',
        filter: (a) => a.id !== state.accountId && (!debt || a.type === 'credit_card' || isLoan(a))
      });
      to.addEventListener('change', () => {
        state.toAccountId = to.value;
        if (debt) state.type = isLoan(lk.accounts.get(to.value)) ? 'loan_payment' : 'card_payment';
        state.interestTouched = false;
        draw();
      });
      parts.push(field({ label: debt ? 'Pay off' : 'To', input: to }).el);

      // Loan: split principal and interest (AR-4.2). Pre-filled estimate; the statement wins.
      if (state.type === 'loan_payment' && state.toAccountId) {
        if (!state.interestTouched) state.interest = suggestLoanInterest(repo, state.toAccountId, state.date);
        const e = exp(state.accountId);
        const int = h('input', { class: 'input', inputmode: 'decimal', value: state.interest != null ? toInputString(state.interest, e) : '' });
        int.addEventListener('change', () => readAmount(int.value, (v) => { state.interest = v ?? 0; state.interestTouched = true; draw(); }, e));
        const principal = state.amount != null ? state.amount - (state.interest || 0) : null;
        parts.push(field({
          label: 'Of which interest', input: int,
          hint: principal != null && principal >= 0
            ? `${money(principal, curOf(state.accountId), lk.currencies)} reduces the loan. Only the interest counts as spending. Check against your bank statement.`
            : 'Estimated from the loan terms. Check against your bank statement.'
        }).el);
      }

      if (state.toAccountId && curOf(state.toAccountId) !== curOf(state.accountId)) {
        const toAmt = h('input', { class: 'input', inputmode: 'decimal', value: state.toAmount != null ? toInputString(state.toAmount, exp(state.toAccountId)) : '' });
        toAmt.addEventListener('change', () => readAmount(toAmt.value, (v) => { state.toAmount = v; draw(); }, exp(state.toAccountId)));
        const rate = state.amount && state.toAmount ? (state.amount / 10 ** exp(state.accountId)) / (state.toAmount / 10 ** exp(state.toAccountId)) : null;
        parts.push(field({
          label: `Amount received (${curOf(state.toAccountId)})`, input: toAmt,
          hint: rate ? `Effective rate: 1 ${curOf(state.toAccountId)} = ${rate.toFixed(4)} ${curOf(state.accountId)}` : 'What actually arrived, after fees.'
        }).el);
      }
    }

    // Date with quick chips
    const date = h('input', { class: 'input', type: 'date', value: state.date, max: addDays(todayISO(), 366) });
    date.addEventListener('change', () => { state.date = date.value; state.dupConfirmed = false; state.dupWarning = false; });
    const chip = (label, value) => h('button', {
      type: 'button', class: `chip ${state.date === value ? 'on' : ''}`, text: label,
      onClick: () => { state.date = value; state.dupConfirmed = false; state.dupWarning = false; draw(); }
    });
    parts.push(h('div', { class: 'field' },
      h('label', { text: 'Date', for: 'tx-date' }),
      h('div', { class: 'row date-row' }, Object.assign(date, { id: 'tx-date' }), chip('Today', todayISO()), chip('Yesterday', addDays(todayISO(), -1)))));

    // Description with autocomplete from history
    const listId = 'desc-suggestions';
    const desc = h('input', { class: 'input', value: state.description, list: listId, autocomplete: 'off', maxlength: 120, placeholder: t === 'expense' ? 'e.g. Tesco, Grab, TNB bill' : '' });
    desc.addEventListener('change', () => {
      state.description = desc.value;
      // Picking a past description suggests its last category (UI §3.3).
      if (!isTransfer && !state.split && !state.lines[0].categoryId) {
        const past = repo.all('transactions').filter((x) => x.description === desc.value && x.type === state.type).sort((a, b) => b.date.localeCompare(a.date))[0];
        const cat = past?.entry?.lines?.[0]?.categoryId;
        if (cat) { state.lines[0].categoryId = cat; draw(); }
      }
    });
    const seen = [...new Set(repo.all('transactions').map((x) => x.description).filter(Boolean))].slice(-200);
    parts.push(field({ label: 'Description', input: desc }).el, h('datalist', { id: listId }, seen.map((s) => h('option', { value: s }))));

    // Notes (collapsed)
    const notes = h('textarea', { class: 'input', rows: 2, maxlength: 500 }, state.notes);
    notes.addEventListener('change', () => { state.notes = notes.value; });
    parts.push(h('details', { class: 'more', open: Boolean(state.notes) }, h('summary', { text: 'Notes' }), notes));

    // Repeat (new only)
    if (!existing && !template) parts.push(repeatEditor());

    parts.push(errorBox);

    // Actions
    const save = h('button', { class: 'btn btn-primary btn-block', type: 'submit', text: state.dupWarning ? 'Save anyway' : 'Save' });
    const actions = [save];
    if (existing) {
      actions.push(h('div', { class: 'btn-row secondary-actions' },
        h('button', { class: 'btn btn-secondary', type: 'button', text: existing.status === 'void' ? 'Restore (un-void)' : 'Void', onClick: toggleVoid }),
        h('button', { class: 'btn btn-secondary btn-danger-text', type: 'button', onClick: remove }, icon('trash'), 'Delete')));
    }
    mount(form, ...parts, h('div', { class: 'form-actions' }, ...actions));
    form.onsubmit = busy(save, submit);
  }

  function readAmount(text, set, exponent) {
    try {
      set(parseAmount(text, exponent));
      errorBox.textContent = '';
    } catch (e) {
      errorBox.textContent = e.message;
    }
  }

  function categoryPicker(kind) {
    const selected = state.lines[0].categoryId;
    // Recent categories first: the ones you actually use.
    const recent = [];
    for (const tx of [...repo.all('transactions')].sort((a, b) => b.date.localeCompare(a.date))) {
      for (const p of tx.postings) {
        const c = p.categoryId && lk.categories.get(p.categoryId);
        if (c && c.kind === kind && !c.archived && !recent.includes(c.id)) recent.push(c.id);
      }
      if (recent.length >= 8) break;
    }
    // Before there's history, lead with everyday categories rather than A–Z.
    const common = (COMMON_CATEGORIES[kind] || []).filter((id) => lk.categories.get(id) && !lk.categories.get(id).archived);
    const fallback = [...common, ...categoryOptions(lk.categories, kind).map(([v]) => v)].filter((v, i, arr) => !recent.includes(v) && arr.indexOf(v) === i);
    const chips = [...recent, ...fallback].slice(0, 8);
    if (selected && !chips.includes(selected)) chips.unshift(selected);

    const all = select([['', 'All categories…'], ...categoryOptions(lk.categories, kind, selected)], chips.includes(selected) ? '' : selected, { 'aria-label': 'All categories' });
    all.addEventListener('change', () => { if (all.value) { state.lines[0].categoryId = all.value; draw(); } });

    return h('div', { class: 'field' },
      h('span', { class: 'label', text: 'Category' }),
      h('div', { class: 'chip-grid', role: 'radiogroup', 'aria-label': 'Category' },
        chips.map((cid) => h('button', {
          type: 'button', role: 'radio', 'aria-checked': String(cid === selected), class: `chip ${cid === selected ? 'on' : ''}`,
          text: lk.categories.get(cid)?.name, onClick: () => { state.lines[0].categoryId = cid; draw(); }
        }))),
      h('div', { class: 'row' }, all,
        h('button', { class: 'btn btn-text', type: 'button', text: 'Split', onClick: () => {
          state.split = true;
          state.lines = [{ categoryId: state.lines[0].categoryId, amountMinor: state.amount }, { categoryId: '', amountMinor: null }];
          draw();
        } })));
  }

  function splitEditor(kind) {
    const e = exp(state.accountId);
    const total = state.lines.reduce((s, l) => s + (l.amountMinor || 0), 0);
    const rows = state.lines.map((line, i) => {
      const cat = select([['', 'Category'], ...categoryOptions(lk.categories, kind, line.categoryId)], line.categoryId, { 'aria-label': `Line ${i + 1} category` });
      cat.addEventListener('change', () => { line.categoryId = cat.value; });
      const amt = h('input', { class: 'input split-amount', inputmode: 'decimal', placeholder: '0.00', 'aria-label': `Line ${i + 1} amount`, value: line.amountMinor != null ? toInputString(line.amountMinor, e) : '' });
      amt.addEventListener('change', () => readAmount(amt.value, (v) => { line.amountMinor = v; draw(); }, e));
      const memo = h('input', { class: 'input', placeholder: 'Note (optional)', value: line.memo || '', 'aria-label': `Line ${i + 1} note` });
      memo.addEventListener('change', () => { line.memo = memo.value; });
      return h('li', { class: 'split-line' }, cat, amt, memo,
        state.lines.length > 2 && h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Remove line ${i + 1}`, onClick: () => { state.lines.splice(i, 1); draw(); } }, icon('x')));
    });
    return h('div', { class: 'field' },
      h('div', { class: 'row-between' }, h('span', { class: 'label', text: 'Split between categories' }),
        h('button', { class: 'btn btn-text', type: 'button', text: 'Undo split', onClick: () => {
          state.split = false; state.amount = total || null; state.lines = [{ categoryId: state.lines[0].categoryId, amountMinor: total || null }]; draw();
        } })),
      h('ul', { class: 'split-list' }, rows),
      h('div', { class: 'row-between' },
        h('button', { class: 'btn btn-text', type: 'button', onClick: () => { state.lines.push({ categoryId: '', amountMinor: null }); draw(); } }, icon('plus'), 'Add line'),
        h('span', { class: 'amount', text: `Total ${money(total, curOf(state.accountId), lk.currencies)}` })));
  }

  function repeatEditor() {
    const toggle = h('input', { type: 'checkbox', checked: state.repeat });
    toggle.addEventListener('change', () => { state.repeat = toggle.checked; draw(); });
    const freq = select(Object.entries(FREQUENCIES), state.freq, { 'aria-label': 'How often' });
    freq.addEventListener('change', () => { state.freq = freq.value; draw(); });
    const interval = h('input', { class: 'input', type: 'number', min: 2, max: 24, value: state.interval > 1 ? state.interval : 3, 'aria-label': 'Every how many months' });
    interval.addEventListener('change', () => { state.interval = Math.max(2, Number(interval.value) || 2); });
    return h('div', { class: 'field' },
      h('label', { class: 'check' }, toggle, h('span', { text: 'Repeat this (bills, salary, subscriptions)' })),
      state.repeat && h('div', { class: 'row' }, freq, state.freq === 'every_n_months' && interval),
      state.repeat && h('p', { class: 'field-hint', text: 'Future dates appear under Recurring for you to confirm. Nothing is posted automatically.' }));
  }

  function entry() {
    const isTransfer = state.type === 'transfer' || isDebtType(state.type);
    const lines = state.split ? state.lines.filter((l) => l.categoryId || l.amountMinor) : [{ ...state.lines[0], amountMinor: state.amount }];
    // Paying a debt: the account it goes to decides card vs loan, so the owner never has to.
    const type = isDebtType(state.type) ? (isLoan(lk.accounts.get(state.toAccountId)) ? 'loan_payment' : 'card_payment') : state.type;
    return {
      id: existing?.id,
      type,
      date: state.date,
      accountId: state.accountId,
      description: state.description,
      notes: state.notes,
      clientRequestId,
      ...(isTransfer
        ? { toAccountId: state.toAccountId, amountMinor: state.amount, toAmountMinor: state.toAmount, ...(type === 'loan_payment' ? { interestMinor: state.interest || 0 } : {}) }
        : { lines }),
      ...(template ? { recurringTemplateId: template.id, recurringDueDate: q.get('due') } : {})
    };
  }

  async function submit(e) {
    e?.preventDefault();
    // Pick up a typed-but-not-yet-changed amount (pressing Enter in the field).
    const amt = form.querySelector('.amount-input');
    if (amt && amt.value !== (state.amount != null ? toInputString(state.amount, exp(state.accountId)) : '')) {
      try { state.amount = parseAmount(amt.value, exp(state.accountId)); } catch (err) { errorBox.textContent = err.message; return; }
    }
    errorBox.textContent = '';
    try {
      const record = prepareTransaction(repo, entry());
      if (!state.dupConfirmed) {
        const dups = duplicatesFor(repo, record);
        if (dups.length) {
          state.dupConfirmed = true;
          state.dupWarning = true;
          draw();
          errorBox.replaceChildren(h('div', { class: 'alert alert-warning' }, icon('alert'),
            h('p', { class: 'grow', text: `A similar ${TX_TYPES[record.type].toLowerCase()} is already recorded on ${formatDate(dups[0].date)}. Save anyway?` })));
          return;
        }
      }
      if (state.repeat && !existing) {
        const tpl = await saveTemplate(repo, {
          name: state.description || lk.categories.get(state.lines[0]?.categoryId)?.name || TX_TYPES[state.type],
          entry: { ...entry(), id: undefined, clientRequestId: undefined },
          schedule: { freq: state.freq, interval: state.freq === 'every_n_months' ? state.interval : 1, dayOfMonth: Number(state.date.slice(8, 10)), startDate: state.date }
        });
        await saveTransaction(repo, { ...entry(), recurringTemplateId: tpl.id, recurringDueDate: state.date });
      } else {
        await saveTransaction(repo, entry());
      }
      rememberAccount(state.accountId);
      const saved = repo.all('transactions').find((t) => t.clientRequestId === clientRequestId) || existing;
      toast(existing ? 'Saved' : `${TX_TYPES[state.type]} recorded`, {
        action: !existing && saved ? { label: 'Undo', fn: async () => { await deleteTransaction(repo, saved.id); ctx.rerender(); } } : null,
        timeout: 8000
      });
      ctx.navigate(returnTo ? `#/${returnTo}` : `#/transactions?month=${monthOf(state.date)}`);
    } catch (err) {
      if (err instanceof LedgerError || err instanceof MoneyError) errorBox.textContent = err.message;
      else throw err;
    }
  }

  async function toggleVoid() {
    try { await setVoid(repo, existing.id, existing.status !== 'void'); } catch (e) { return toast(e.message, { type: 'error', timeout: 8000 }); }
    toast(existing.status === 'void' ? 'Transaction restored' : 'Transaction voided. It no longer counts in balances.');
    ctx.navigate(`#/transactions?month=${monthOf(existing.date)}`);
  }

  async function remove() {
    try { await deleteTransaction(repo, existing.id); } catch (e) { return toast(e.message, { type: 'error', timeout: 8000 }); }
    toast('Transaction deleted', { timeout: 8000, action: { label: 'Undo', fn: async () => { await undeleteTransaction(repo, existing.id); ctx.rerender(); } } });
    ctx.navigate(returnTo ? `#/${returnTo}` : `#/transactions?month=${monthOf(existing.date)}`);
  }

  draw();
  const split = splitLink(repo, existing);
  mount(main, split ? h('div', { class: 'stack' }, h('div', {}, split), form) : form);
  form.querySelector('.amount-input')?.focus();
}

// Opening balances and adjustments are created by the account screens; here they can only be voided or deleted.
function renderReadOnly(main, ctx, tx, lk) {
  const d = describeTx(tx, lk);
  mount(main, h('div', { class: 'stack' },
    h('section', { class: 'card stack-sm' },
      h('h2', { text: d.title }),
      h('p', { class: 'muted small', text: `${d.subtitle} · ${formatDate(tx.date)}` }),
      h('p', { class: 'amount amount-lg', text: money(d.amount, d.currency, lk.currencies) }),
      h('p', { class: 'small muted', text: tx.contractId ? 'Part of a contract. Change it from the contract page.' : tx.type === 'opening' ? 'To change an opening balance, delete it and reconcile the account instead.' : tx.type === 'trade' ? 'To correct a trade, delete it and record it again under Investments.' : 'Created by reconciling the account.' })),
    tx.contractId ? h('div', { class: 'btn-row' }, h('a', { class: 'btn btn-secondary', href: `#/contracts/${tx.contractId}`, text: 'Open contract' }), splitLink(ctx.repo, tx)) : h('div', { class: 'btn-row' },
      h('button', { class: 'btn btn-secondary btn-danger-text', type: 'button', onClick: async () => {
        try { await deleteTransaction(ctx.repo, tx.id); } catch (e) { return toast(e.message, { type: 'error', timeout: 8000 }); }
        toast('Deleted', { timeout: 8000, action: { label: 'Undo', fn: async () => { await undeleteTransaction(ctx.repo, tx.id); ctx.rerender(); } } });
        ctx.navigate('#/transactions');
      } }, icon('trash'), 'Delete'))));
}

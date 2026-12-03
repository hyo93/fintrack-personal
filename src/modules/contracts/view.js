// Offshore contracts board (UI_SPECIFICATION §3.9).
import { h, mount, icon, field, busy } from '../../components/dom.js';
import { toast, confirmDialog } from '../../components/feedback.js';
import { parseAmount, toInputString, MoneyError } from '../../core/money.js';
import { todayISO, formatDate, addDays } from '../../core/dates.js';
import { CONTRACT_STATUS, canMove } from '../../core/contracts.js';
import { isLive } from '../../core/ledger.js';
import {
  lookups, contractState, contractHistoryFor, saveContract, moveContract, recordContractPayment, deleteContract, receivedInto, LedgerError
} from '../finance.js';
import { money, select, accountSelect, emptyState, segmented, categoryOptions } from '../ui.js';

const ORDER = ['expected', 'confirmed', 'earned', 'received', 'cancelled'];
const BADGE = { expected: '', confirmed: 'badge-ok', earned: 'badge-warn', received: 'badge-ok', cancelled: '' };

export function renderContracts(main, ctx) {
  const [first, second] = ctx.params.path;
  if (first === 'new') return renderForm(main, ctx, null);
  if (first === 'history') return renderHistory(main, ctx);
  if (first && second === 'edit') return renderForm(main, ctx, first);
  if (first) return renderDetail(main, ctx, first);
  return renderBoard(main, ctx);
}

function renderBoard(main, ctx) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const today = todayISO();
  const contracts = repo.all('contracts');
  const view = ctx.params.query.get('show') || 'open';
  const fmtMyr = (v) => money(v, 'MYR', lk.currencies);
  const myr = (minor, cur) => lk.toBase(minor, cur, today)?.baseMinor ?? 0;

  if (!contracts.length) {
    return mount(main, emptyState({
      ic: 'briefcase', title: 'Track your contracts',
      body: 'Log a contract as soon as the agency mentions it. Expected work never counts as money until it’s confirmed, earned and finally paid, so your cash and forecast stay honest.',
      action: h('a', { class: 'btn btn-primary', href: '#/contracts/new' }, icon('plus'), 'Add contract')
    }));
  }

  const states = new Map(contracts.map((c) => [c.id, contractState(repo, c)]));
  const sum = (status, f) => contracts.filter((c) => c.status === status).reduce((s, c) => s + f(c), 0);
  const pipeline = sum('expected', (c) => myr(c.netMinor, c.currency));
  const weighted = sum('expected', (c) => Math.round((myr(c.netMinor, c.currency) * (c.probabilityPct ?? 100)) / 100));
  const confirmed = sum('confirmed', (c) => myr(states.get(c.id).due, c.currency));
  const owed = sum('earned', (c) => myr(states.get(c.id).due, c.currency));
  const year = today.slice(0, 4);
  const receivedYear = repo.all('transactions').filter((t) => isLive(t) && t.type === 'contract_receipt' && t.date.startsWith(year))
    .reduce((s, t) => s + t.postings.filter((p) => p.accountId && p.amountMinor > 0).reduce((a, p) => a + p.baseAmountMinor, 0), 0);

  const card = (c) => {
    const st = states.get(c.id);
    const overdue = ['confirmed', 'earned'].includes(c.status) && c.expectedPayDate < today;
    const amount = c.status === 'received' ? st.ledger.receivedBase : null;
    return h('li', {},
      h('a', { class: 'list-item contract', href: `#/contracts/${c.id}` },
        h('div', { class: 'grow' },
          h('div', { class: 'row contract-top' }, h('span', { class: 'tx-title', text: c.title }), h('span', { class: `badge ${BADGE[c.status]}`, text: CONTRACT_STATUS[c.status] })),
          h('div', { class: 'tx-sub', text: [c.client, c.startDate && c.endDate ? `${formatDate(c.startDate, { day: 'numeric', month: 'short' })} – ${formatDate(c.endDate, { day: 'numeric', month: 'short' })}` : null].filter(Boolean).join(' · ') }),
          h('div', { class: `tx-sub ${overdue ? 'tone-warning' : ''}`, text: c.status === 'received' ? 'Paid' : c.status === 'cancelled' ? 'Cancelled' : `${overdue ? 'Overdue · expected' : 'Pay expected'} ${formatDate(c.expectedPayDate)}${c.status === 'expected' ? ` · ${c.probabilityPct ?? 100}% likely` : ''}` })),
        h('div', { class: 'align-end' },
          h('div', { class: 'amount', text: amount != null ? fmtMyr(amount) : money(c.status === 'earned' || c.status === 'confirmed' ? st.due : c.netMinor, c.currency, lk.currencies) }),
          c.currency !== 'MYR' && amount == null && h('div', { class: 'tx-sub', text: lk.toBase(1, c.currency, today) ? `≈ ${fmtMyr(myr(c.netMinor, c.currency))}` : 'no FX rate' }))));
  };

  const open = contracts.filter((c) => ['expected', 'confirmed', 'earned'].includes(c.status));
  const closed = contracts.filter((c) => ['received', 'cancelled'].includes(c.status));
  const list = (view === 'open' ? open : closed).sort((a, b) =>
    ORDER.indexOf(b.status) - ORDER.indexOf(a.status) || a.expectedPayDate.localeCompare(b.expectedPayDate));
  const groups = ORDER.map((s) => [s, list.filter((c) => c.status === s)]).filter(([, l]) => l.length);

  mount(main, h('div', { class: 'stack' },
    h('dl', { class: 'summary-bar summary-4' },
      h('div', {}, h('dt', { text: 'Owed to you' }), h('dd', { class: 'amount', text: fmtMyr(owed) })),
      h('div', {}, h('dt', { text: 'Confirmed' }), h('dd', { class: 'amount', text: fmtMyr(confirmed) })),
      h('div', {}, h('dt', { text: 'Pipeline' }), h('dd', { class: 'amount', text: fmtMyr(weighted) }), pipeline !== weighted && h('dd', { class: 'tx-sub', text: `of ${fmtMyr(pipeline)} if all happen` })),
      h('div', {}, h('dt', { text: `Received ${year}` }), h('dd', { class: 'amount tone-positive', text: fmtMyr(receivedYear) }))),
    h('div', { class: 'row-between' },
      segmented([['open', `Open (${open.length})`], ['closed', `Closed (${closed.length})`]], view, (v) => ctx.navigate(`#/contracts?show=${v}`), 'Show'),
      h('div', { class: 'btn-row' },
        h('a', { class: 'btn btn-secondary btn-sm', href: '#/contracts/history' }, icon('chart'), 'History & earnings'),
        h('a', { class: 'btn btn-primary btn-sm', href: '#/contracts/new' }, icon('plus'), 'Add'))),
    groups.length
      ? h('div', { class: 'stack-sm' }, groups.map(([s, l]) => h('section', {},
        h('div', { class: 'group-head' }, h('h2', { text: CONTRACT_STATUS[s] }),
          s === 'expected' && h('span', { class: 'tx-sub', text: 'Not counted in cash or the base forecast' }),
          s === 'earned' && h('span', { class: 'tx-sub', text: 'Work done, waiting for payment' })),
        h('ul', { class: 'list' }, l.map(card)))))
      : h('p', { class: 'muted small', text: view === 'open' ? 'No open contracts.' : 'Nothing paid or cancelled yet.' })));
}

function renderForm(main, ctx, id) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const prev = id ? repo.get('contracts', id) : null;
  ctx.setTitle(prev ? 'Edit contract' : 'New contract');
  const locked = prev && !['expected', 'confirmed'].includes(prev.status);
  const state = { status: prev?.status === 'confirmed' ? 'confirmed' : 'expected', useGross: Boolean(prev?.grossMinor) };

  const title = h('input', { class: 'input', value: prev?.title || '', maxlength: 80, placeholder: 'e.g. FPSO hitch Jan–Feb' });
  const client = h('input', { class: 'input', value: prev?.client || '', maxlength: 60, placeholder: 'Agency or operator' });
  const currency = select([...lk.currencies.values()].filter((c) => c.exponent === 2).map((c) => [c.code, c.code]), prev?.currency || 'MYR', { disabled: locked });
  const net = h('input', { class: 'input', inputmode: 'decimal', placeholder: '0.00', value: prev ? toInputString(prev.netMinor) : '', disabled: locked });
  const gross = h('input', { class: 'input', inputmode: 'decimal', placeholder: '0.00', value: prev?.grossMinor ? toInputString(prev.grossMinor) : '', disabled: locked });
  const deductions = h('input', { class: 'input', inputmode: 'decimal', placeholder: '0.00', value: prev?.deductionsMinor ? toInputString(prev.deductionsMinor) : '', disabled: locked });
  const start = h('input', { class: 'input', type: 'date', value: prev?.startDate || '' });
  const end = h('input', { class: 'input', type: 'date', value: prev?.endDate || '' });
  const workDays = h('input', { class: 'input', type: 'number', min: 0, max: 366, inputmode: 'numeric', placeholder: 'Sign-on to sign-off', value: prev?.workDays ?? '' });
  const pay = h('input', { class: 'input', type: 'date', value: prev?.expectedPayDate || addDays(todayISO(), 45) });
  const prob = h('input', { class: 'input', type: 'number', min: 0, max: 100, step: 5, value: prev?.probabilityPct ?? 70 });
  const deposit = accountSelect(lk.accounts, prev?.depositAccountId || '', { placeholder: 'Usually paid into…', filter: (a) => a.class === 'asset' && a.valuationMode === 'ledger' });
  const notes = h('textarea', { class: 'input', rows: 2, maxlength: 500 }, prev?.notes || '');
  const err = h('div', { class: 'form-error', role: 'alert' });
  const probField = field({ label: 'How likely (%)', input: prob, hint: 'Only used in the optimistic forecast.' });
  const amounts = h('div', { class: 'stack-sm' });

  const drawAmounts = () => {
    mount(amounts,
      h('div', { class: 'grid-2' },
        field({ label: 'Currency', input: currency }).el,
        state.useGross ? field({ label: 'Gross amount', input: gross }).el : field({ label: 'Net amount you’ll receive', input: net }).el),
      state.useGross && field({ label: 'Deductions (tax, agency, insurance)', input: deductions, hint: 'Net = gross − deductions. Net is what the forecast uses.' }).el,
      !locked && h('button', { class: 'btn btn-text', type: 'button', text: state.useGross ? 'Enter net only' : 'Enter gross and deductions instead', onClick: () => { state.useGross = !state.useGross; drawAmounts(); } }),
      locked && h('p', { class: 'field-hint', text: 'The amount is locked once earned. Record the actual payment; any difference is booked automatically.' }));
  };
  drawAmounts();

  const statusPick = !prev && segmented([['expected', 'Expected'], ['confirmed', 'Confirmed']], state.status, (v) => {
    state.status = v; probField.el.hidden = v !== 'expected';
    statusPick.querySelectorAll('button').forEach((b) => { const on = b.textContent.toLowerCase() === v; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
  }, 'Status');
  probField.el.hidden = (prev?.status || state.status) !== 'expected';

  const save = h('button', { class: 'btn btn-primary btn-block', type: 'submit', text: prev ? 'Save' : 'Add contract' });
  const form = h('form', { class: 'tx-form', novalidate: true },
    statusPick && h('div', { class: 'field' }, h('span', { class: 'label', text: 'Status' }), statusPick,
      h('p', { class: 'field-hint', text: 'Expected: talked about, not signed. Confirmed: contract signed, work not done yet.' })),
    field({ label: 'Name', input: title }).el,
    field({ label: 'Client', input: client }).el,
    amounts,
    h('div', { class: 'grid-2' }, field({ label: 'Sign-on', input: start }).el, field({ label: 'Sign-off', input: end }).el),
    field({ label: 'Actual working days (optional)', input: workDays, hint: 'Leave empty to count sign-on to sign-off.' }).el,
    field({ label: 'Expected payment date', input: pay, hint: 'When the money should reach your account. The forecast places it in this month.' }).el,
    probField.el,
    field({ label: 'Paid into', input: deposit }).el,
    h('details', { class: 'more', open: Boolean(prev?.notes) }, h('summary', { text: 'Notes' }), notes),
    err,
    h('div', { class: 'form-actions' }, save));

  form.onsubmit = busy(save, async (e) => {
    e.preventDefault();
    err.textContent = '';
    try {
      const c = await saveContract(repo, {
        id: prev?.id, title: title.value, client: client.value, status: state.status, probabilityPct: prob.value,
        startDate: start.value, endDate: end.value, workDays: workDays.value, expectedPayDate: pay.value, currency: currency.value,
        netMinor: locked ? prev.netMinor : parseAmount(net.value), grossMinor: state.useGross ? parseAmount(gross.value) || 0 : 0,
        deductionsMinor: state.useGross ? parseAmount(deductions.value) || 0 : 0, depositAccountId: deposit.value, notes: notes.value
      });
      toast(prev ? 'Contract saved' : `${c.title} added`);
      ctx.navigate(`#/contracts/${c.id}`);
    } catch (ex) {
      if (ex instanceof LedgerError || ex instanceof MoneyError) err.textContent = ex.message; else throw ex;
    }
  });
  mount(main, form);
  title.focus();
}

function renderDetail(main, ctx, id) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const c = repo.get('contracts', id);
  if (!c) return mount(main, emptyState({ title: 'Contract not found', action: h('a', { class: 'btn btn-secondary', href: '#/contracts' }, 'All contracts') }));
  ctx.setTitle(c.title);
  const st = contractState(repo, c);
  const fmt = (v) => money(v, c.currency, lk.currencies);
  const today = todayISO();
  const act = async (fn, msg) => {
    try { await fn(); toast(msg); ctx.rerender(); } catch (e) { toast(e.message, { type: 'error', timeout: 8000 }); }
  };

  // Status actions: one primary next step, plus undo/cancel.
  const actions = [];
  const dateInput = h('input', { class: 'input', type: 'date', value: today, 'aria-label': 'Date' });
  if (c.status === 'expected') actions.push(h('button', { class: 'btn btn-primary', type: 'button', text: 'Mark confirmed', onClick: () => act(() => moveContract(repo, id, 'confirmed'), 'Marked confirmed. It now counts in the base forecast.') }));
  if (c.status === 'confirmed' || c.status === 'expected') {
    actions.push(h('details', { class: 'more card' }, h('summary', { text: 'Work finished: mark earned' }),
      h('div', { class: 'stack-sm' },
        h('p', { class: 'small', text: 'Records the money as owed to you. It doesn’t touch your bank balance until it’s paid.' }),
        field({ label: 'Work completed on', input: dateInput }).el,
        h('div', {}, h('button', { class: 'btn btn-primary btn-sm', type: 'button', text: 'Mark earned', onClick: () => act(() => moveContract(repo, id, 'earned', { date: dateInput.value || today }), 'Marked earned: shown as owed to you') })))));
  }
  if (['expected', 'confirmed', 'earned'].includes(c.status)) actions.push(paymentForm(ctx, lk, c, st));

  const secondary = [];
  if (c.status === 'confirmed') secondary.push(h('button', { class: 'btn btn-text', type: 'button', text: 'Back to expected', onClick: () => act(() => moveContract(repo, id, 'expected'), 'Moved back to expected') }));
  // Undo goes back to where it came from (an unsigned contract must not become confirmed).
  const before = [...(c.history || [])].reverse().find((e) => e.status === 'expected' || e.status === 'confirmed')?.status || 'confirmed';
  if (c.status === 'earned' && !st.ledger.cleared) secondary.push(h('button', { class: 'btn btn-text', type: 'button', text: 'Undo earned', onClick: () => act(() => moveContract(repo, id, before), `Back to ${before}`) }));
  if (canMove(c.status, 'cancelled')) {
    secondary.push(h('button', { class: 'btn btn-text btn-danger-text', type: 'button', text: 'Cancel contract', onClick: async () => {
      const writeoff = c.status === 'earned' && st.ledger.outstanding > 0;
      const ok = await confirmDialog({
        title: `Cancel “${c.title}”?`,
        body: writeoff ? `${fmt(st.ledger.outstanding)} is still owed. It will be written off as a bad-debt expense today; earlier months stay as they were.` : 'It will no longer appear in forecasts.',
        confirmLabel: 'Cancel contract', danger: true
      });
      if (ok) act(() => moveContract(repo, id, 'cancelled', { reason: 'Cancelled by user' }), 'Contract cancelled');
    } }));
  }
  if (!st.ledger.transactions.length) secondary.push(h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Delete contract', onClick: async () => {
    const ok = await confirmDialog({ title: 'Delete this contract?', body: 'Use this only for mistakes. Nothing has been earned or paid on it.', confirmLabel: 'Delete', danger: true });
    if (ok) { await deleteContract(repo, id); toast('Contract deleted'); ctx.navigate('#/contracts'); }
  } }, icon('trash')));

  mount(main, h('div', { class: 'stack' },
    h('section', { class: 'account-head' },
      h('div', {},
        h('p', { class: 'muted small' }, h('span', { class: `badge ${BADGE[c.status]}`, text: CONTRACT_STATUS[c.status] }), ` ${c.client || ''}`),
        h('p', { class: 'amount amount-lg', text: fmt(c.netMinor) }),
        c.grossMinor > 0 && h('p', { class: 'small muted', text: `Gross ${fmt(c.grossMinor)} − deductions ${fmt(c.deductionsMinor)}` })),
      h('a', { class: 'btn btn-secondary btn-sm', href: `#/contracts/${id}/edit` }, icon('edit'), 'Edit')),
    h('section', { class: 'card' }, h('dl', { class: 'kv' },
      c.startDate && h('dt', { text: 'Work' }), c.startDate && h('dd', { text: `${formatDate(c.startDate)}${c.endDate ? ` – ${formatDate(c.endDate)}` : ''}` }),
      h('dt', { text: 'Expected payment' }), h('dd', { class: c.expectedPayDate < today && ['confirmed', 'earned'].includes(c.status) ? 'tone-warning' : '', text: formatDate(c.expectedPayDate) }),
      c.status === 'expected' && h('dt', { text: 'Likelihood' }), c.status === 'expected' && h('dd', { text: `${c.probabilityPct ?? 100}%` }),
      st.ledger.earned > 0 && h('dt', { text: 'Still owed' }), st.ledger.earned > 0 && h('dd', { text: fmt(st.ledger.outstanding) }),
      st.ledger.receivedBase > 0 && h('dt', { text: 'Received' }), st.ledger.receivedBase > 0 && h('dd', { text: money(st.ledger.receivedBase, 'MYR', lk.currencies) }))),
    ...actions,
    secondary.length > 0 && h('div', { class: 'btn-row' }, secondary),
    h('section', {},
      h('div', { class: 'group-head' }, h('h2', { text: 'History' })),
      h('ol', { class: 'timeline' }, [...(c.history || [])].reverse().map((e) => h('li', {},
        h('span', { class: 'tx-title', text: `${CONTRACT_STATUS[e.status] || e.status}${e.note ? ` · ${e.note}` : ''}` }),
        h('span', { class: 'tx-sub', text: new Date(e.at).toLocaleString('en-MY', { dateStyle: 'medium', timeStyle: 'short' }) }))))),
    c.notes && h('p', { class: 'small muted', text: c.notes })));
}

function paymentForm(ctx, lk, c, st) {
  const repo = ctx.repo;
  const outstanding = c.status === 'earned' ? st.ledger.outstanding : c.netMinor;
  const account = accountSelect(lk.accounts, c.depositAccountId || '', { placeholder: 'Paid into', filter: (a) => a.class === 'asset' && a.valuationMode === 'ledger' });
  const amount = h('input', { class: 'input', inputmode: 'decimal', placeholder: '0.00' });
  const covered = h('input', { class: 'input', inputmode: 'decimal', placeholder: toInputString(outstanding) });
  const date = h('input', { class: 'input', type: 'date', value: todayISO() });
  const settle = h('input', { type: 'checkbox', checked: true });
  const diffCat = select(categoryOptions(lk.categories, 'expense', 'cat-fees-charges'), 'cat-fees-charges', { 'aria-label': 'Book any shortfall as' });
  const coveredField = field({ label: `Amount of the ${c.currency} contract this covers`, input: covered });
  const err = h('div', { class: 'form-error', role: 'alert' });
  const sync = () => {
    const cur = lk.accounts.get(account.value)?.currency;
    coveredField.el.hidden = settle.checked || !cur || cur === c.currency;
  };
  account.addEventListener('change', sync);
  settle.addEventListener('change', sync);
  const save = h('button', { class: 'btn btn-primary btn-sm', type: 'submit', text: 'Record payment' });
  const clientRequestId = globalThis.crypto.randomUUID();
  const form = h('form', { class: 'stack-sm', novalidate: true },
    h('p', { class: 'small', text: `Still owed: ${money(outstanding, c.currency, lk.currencies)}. Enter what actually arrived in the bank.` }),
    h('div', { class: 'grid-2' }, field({ label: 'Amount received', input: amount }).el, field({ label: 'Date received', input: date }).el),
    field({ label: 'Into account', input: account }).el,
    h('label', { class: 'check' }, settle, h('span', {}, 'This settles the contract',
      h('span', { class: 'field-hint block', text: 'Untick for a partial payment. When settled, any shortfall (fees, tax) or exchange-rate difference is booked automatically.' }))),
    coveredField.el,
    h('div', { class: 'field' }, h('label', { text: 'Book a shortfall as' }), diffCat),
    err, h('div', {}, save));
  sync();
  form.onsubmit = busy(save, async (e) => {
    e.preventDefault();
    err.textContent = '';
    try {
      const acc = lk.accounts.get(account.value);
      const exp = lk.currencies.get(acc?.currency)?.exponent ?? 2;
      await recordContractPayment(repo, c.id, {
        date: date.value, accountId: account.value, amountMinor: parseAmount(amount.value, exp),
        coveredMinor: !coveredField.el.hidden && covered.value ? parseAmount(covered.value) : undefined, settle: settle.checked,
        differenceCategoryId: diffCat.value, clientRequestId
      });
      // Offer to decide straight away what the money is for.
      const paid = repo.all('transactions').find((t) => t.clientRequestId === clientRequestId);
      toast(settle.checked ? 'Payment recorded. Contract received.' : 'Partial payment recorded', {
        timeout: 12000, action: paid && receivedInto(repo, paid) ? { label: 'Split it', fn: () => ctx.navigate(`#/allocate/new?tx=${paid.id}`) } : null
      });
      ctx.rerender();
    } catch (ex) {
      if (ex instanceof LedgerError || ex instanceof MoneyError) err.textContent = ex.message; else throw ex;
    }
  });
  return h('details', { class: 'more card', open: c.status === 'earned' }, h('summary', { text: 'Money arrived: record payment' }), form);
}

// History & earnings (owner request C): what contracts really bring in per year, per contract and per day.
function renderHistory(main, ctx) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const today = todayISO();
  const hist = contractHistoryFor(repo, today);
  const fmt = (v) => money(v, 'MYR', lk.currencies);
  ctx.setTitle('Contract history');
  if (!hist.list.length) {
    return mount(main, emptyState({ ic: 'briefcase', title: 'No contracts worked yet', body: 'Add contracts with their sign-on and sign-off dates. Once paid, this page shows your real yearly earnings, days worked and time between contracts.', action: h('a', { class: 'btn btn-primary', href: '#/contracts/new' }, icon('plus'), 'Add contract') }));
  }
  const maxYear = Math.max(1, ...hist.years.map((y) => y.received));
  const dash = (v, f = (x) => x) => (v == null ? '—' : f(v));
  mount(main, h('div', { class: 'stack' },
    h('dl', { class: 'summary-bar summary-4' },
      h('div', {}, h('dt', { text: 'Received, last 12 months' }), h('dd', { class: 'amount', text: fmt(hist.received12) }), h('dd', { class: 'tx-sub', text: `${hist.days12} days worked` })),
      h('div', {}, h('dt', { text: 'Average per contract' }), h('dd', { class: 'amount', text: dash(hist.avgPerContract, fmt) }), h('dd', { class: 'tx-sub', text: hist.avgDays ? `about ${hist.avgDays} days each` : '' })),
      h('div', {}, h('dt', { text: 'Per working day' }), h('dd', { class: 'amount', text: dash(hist.avgPerDay, fmt) })),
      h('div', {}, h('dt', { text: 'Time between contracts' }), h('dd', { class: 'amount', text: dash(hist.avgGapDays, (d) => `${d} days`) }), h('dd', { class: 'tx-sub', text: 'on average' }))),
    h('section', { class: 'card stack-sm' },
      h('h2', { text: 'By year' }),
      h('ul', { class: 'year-bars' }, hist.years.map((y) => {
        const bar = h('span', { class: 'mbar in' });
        bar.style.width = `${(y.received / maxYear) * 100}%`;
        return h('li', {},
          h('span', { class: 'mlabel', text: y.year }),
          h('span', { class: 'mtrack' }, bar),
          h('span', { class: 'amount', text: fmt(y.received) }),
          h('span', { class: 'tx-sub yb-sub', text: `${y.contracts} contract${y.contracts === 1 ? '' : 's'} · ${y.days} days` }));
      })),
      h('p', { class: 'small muted', text: 'Money actually received for contracts that ended in each year. Expected and unpaid amounts aren’t counted.' })),
    h('section', {},
      h('div', { class: 'group-head' }, h('h2', { text: 'Each contract' })),
      h('ul', { class: 'list' }, hist.list.map((x) => h('li', {},
        h('a', { class: 'list-item', href: `#/contracts/${x.contract.id}` },
          h('div', { class: 'grow' },
            h('div', { class: 'tx-title', text: x.contract.title }),
            h('div', { class: 'tx-sub', text: [`${formatDate(x.contract.startDate, { day: 'numeric', month: 'short' })} – ${formatDate(x.contract.endDate, { day: 'numeric', month: 'short', year: 'numeric' })}`, `${x.days} days${x.ongoing ? ' so far' : ''}`].join(' · ') }),
            h('div', { class: 'tx-sub', text: [x.paidOn ? `Paid ${formatDate(x.paidOn)}` : x.ongoing ? 'Onboard' : 'Not paid yet', x.gapBefore != null ? `${x.gapBefore} days after the previous one` : null].filter(Boolean).join(' · ') })),
          h('span', { class: 'amount', text: x.receivedBase ? fmt(x.receivedBase) : '—' }))))))));
}

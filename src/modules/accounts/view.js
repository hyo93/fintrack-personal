// Accounts: grouped list, new/edit form, register with reconcile (UI_SPECIFICATION §3.5).
import { h, mount, icon, field, busy } from '../../components/dom.js';
import { toast } from '../../components/feedback.js';
import { parseAmount, MoneyError } from '../../core/money.js';
import { todayISO, formatDate } from '../../core/dates.js';
import { ACCOUNT_TYPES, ACCOUNT_GROUPS, groupOf } from '../../core/accounts.js';
import { displayBalance, registerRows } from '../../core/balances.js';
import { lookups, balances, cashPosition, saveAccount, setAccountArchived, reconcile, LedgerError } from '../finance.js';
import { money, select, emptyState, describeTx } from '../ui.js';

export function renderAccounts(main, ctx) {
  const [first, second] = ctx.params.path;
  if (first === 'new') return renderAccountForm(main, ctx, null);
  if (first && second === 'edit') return renderAccountForm(main, ctx, first);
  if (first) return renderRegister(main, ctx, first);
  return renderList(main, ctx);
}

function renderList(main, ctx) {
  const lk = lookups(ctx.repo);
  const today = todayISO();
  const bal = balances(ctx.repo, today);
  const all = [...lk.accounts.values()].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const active = all.filter((a) => !a.archived);
  const archived = all.filter((a) => a.archived);

  if (!all.length) {
    return mount(main, emptyState({
      ic: 'wallet', title: 'No accounts yet',
      body: 'Add each place you keep money: bank accounts, cash, e-wallets like Touch ’n Go, and credit cards. Enter today’s balance and FinTrack tracks it from here.',
      action: h('a', { class: 'btn btn-primary', href: '#/accounts/new' }, icon('plus'), 'Add account')
    }));
  }

  const cash = cashPosition(ctx.repo, today);
  const row = (a) => {
    const raw = bal.get(a.id) || 0;
    const shown = displayBalance(a, raw);
    const base = a.currency !== 'MYR' ? lk.toBase(raw, a.currency, today) : null;
    return h('li', {},
      h('a', { class: 'list-item', href: `#/accounts/${a.id}` },
        h('div', { class: 'grow' },
          h('div', { class: 'tx-title', text: a.name }),
          h('div', { class: 'tx-sub', text: [ACCOUNT_TYPES[a.type]?.label, a.institution].filter(Boolean).join(' · ') })),
        h('div', { class: 'align-end' },
          h('div', { class: `amount ${a.class === 'liability' && shown > 0 ? '' : shown < 0 ? 'tone-negative' : ''}`, text: money(shown, a.currency, lk.currencies) }),
          a.class === 'liability' && shown > 0 && h('div', { class: 'tx-sub', text: 'owed' }),
          base && h('div', { class: 'tx-sub', text: `≈ ${money(displayBalance(a, base.baseMinor), 'MYR', lk.currencies)}` }))));
  };

  const groups = ACCOUNT_GROUPS.map(([g, label]) => {
    const list = active.filter((a) => groupOf(a) === g);
    if (!list.length) return null;
    const subtotal = list.reduce((s, a) => s + displayBalance(a, lk.toBase(bal.get(a.id) || 0, a.currency, today)?.baseMinor || 0), 0);
    return h('section', {},
      h('div', { class: 'group-head' }, h('h2', { text: label }), h('span', { class: 'amount muted', text: money(subtotal, 'MYR', lk.currencies) })),
      h('ul', { class: 'list' }, list.map(row)));
  });

  mount(main, h('div', { class: 'stack' },
    h('div', { class: 'row-between' },
      h('p', {}, h('span', { class: 'muted', text: 'Available cash ' }), h('strong', { class: 'amount', text: money(cash.total, 'MYR', lk.currencies) })),
      h('a', { class: 'btn btn-secondary btn-sm', href: '#/accounts/new' }, icon('plus'), 'Add account')),
    cash.missingFx.length > 0 && h('div', { class: 'alert alert-warning' }, icon('alert'),
      h('p', { class: 'grow', text: `${cash.missingFx.map((a) => a.name).join(', ')} not included: no exchange rate for ${[...new Set(cash.missingFx.map((a) => a.currency))].join(', ')}.` }),
      h('a', { class: 'btn btn-text', href: '#/fx', text: 'Add rate' })),
    ...groups,
    archived.length > 0 && h('details', { class: 'more' },
      h('summary', { text: `Archived (${archived.length})` }),
      h('ul', { class: 'list' }, archived.map(row)))));
}

function renderAccountForm(main, ctx, id) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const prev = id ? repo.get('accounts', id) : null;
  ctx.setTitle(prev ? `Edit ${prev.name}` : 'New account');

  const name = h('input', { class: 'input', value: prev?.name || '', maxlength: 60, autocomplete: 'off', placeholder: 'e.g. Maybank Savings' });
  const type = select(Object.entries(ACCOUNT_TYPES).map(([k, d]) => [k, d.label]), prev?.type || 'bank');
  const currency = select([...lk.currencies.values()].map((c) => [c.code, `${c.code} · ${c.name}`]), prev?.currency || 'MYR');
  const liquid = h('input', { type: 'checkbox', checked: prev ? prev.liquid : ACCOUNT_TYPES.bank.liquid });
  const institution = h('input', { class: 'input', value: prev?.institution || '', maxlength: 60, placeholder: 'Bank or provider (optional)' });
  const opening = h('input', { class: 'input', inputmode: 'decimal', placeholder: '0.00', autocomplete: 'off' });
  const openingDate = h('input', { class: 'input', type: 'date', value: todayISO() });
  const openingField = field({ label: 'Balance today', input: opening, hint: 'What the account holds right now.' });
  const err = h('div', { class: 'form-error', role: 'alert' });

  type.addEventListener('change', () => {
    const def = ACCOUNT_TYPES[type.value];
    liquid.checked = def.liquid;
    openingField.el.querySelector('label').textContent = def.class === 'liability' ? 'Amount owed today' : 'Balance today';
    openingField.hint.textContent = def.class === 'liability' ? 'The outstanding balance on your latest statement or app.' : 'What the account holds right now.';
  });

  const save = h('button', { class: 'btn btn-primary btn-block', type: 'submit', text: prev ? 'Save' : 'Add account' });
  const form = h('form', { class: 'tx-form', novalidate: true },
    field({ label: 'Name', input: name }).el,
    field({ label: 'Type', input: type }).el,
    field({ label: 'Currency', input: currency, hint: prev ? 'Fixed once the account has transactions.' : '' }).el,
    field({ label: 'Institution', input: institution }).el,
    h('label', { class: 'check' }, liquid, h('span', {}, 'Counts as available cash', h('span', { class: 'field-hint block', text: 'Money you can spend this week. Usually yes for bank, cash and e-wallets; no for fixed deposits and brokers.' }))),
    !prev && openingField.el,
    !prev && field({ label: 'As of', input: openingDate }).el,
    err,
    h('div', { class: 'form-actions' }, save,
      prev && h('div', { class: 'btn-row secondary-actions' },
        h('button', { class: 'btn btn-secondary', type: 'button', text: prev.archived ? 'Unarchive' : 'Archive',
          onClick: async () => {
            await setAccountArchived(repo, prev.id, !prev.archived);
            toast(prev.archived ? 'Account restored' : 'Account archived. History is kept.');
            ctx.navigate('#/accounts');
          } }))));

  form.onsubmit = busy(save, async (e) => {
    e.preventDefault();
    err.textContent = '';
    try {
      const cur = lk.currencies.get(currency.value);
      const account = await saveAccount(repo, {
        id: prev?.id, name: name.value, type: type.value, currency: currency.value, liquid: liquid.checked,
        institution: institution.value, openingMinor: prev ? 0 : parseAmount(opening.value, cur.exponent) || 0, openingDate: openingDate.value
      });
      toast(prev ? 'Account saved' : `${account.name} added`);
      ctx.navigate(prev ? `#/accounts/${account.id}` : '#/accounts');
    } catch (ex) {
      if (ex instanceof LedgerError || ex instanceof MoneyError) err.textContent = ex.message;
      else throw ex;
    }
  });
  mount(main, form);
  name.focus();
}

function renderRegister(main, ctx, id) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const account = repo.get('accounts', id);
  if (!account) return mount(main, emptyState({ title: 'Account not found', action: h('a', { class: 'btn btn-secondary', href: '#/accounts' }, 'All accounts') }));
  ctx.setTitle(account.name);

  const rows = registerRows(repo.all('transactions'), id).reverse();
  const current = displayBalance(account, balances(repo, todayISO()).get(id) || 0); // same basis as the list
  const exp = lk.currencies.get(account.currency)?.exponent ?? 2;
  const owed = account.class === 'liability';

  // Reconcile inline: progressive disclosure instead of a modal.
  const stmt = h('input', { class: 'input', inputmode: 'decimal', placeholder: '0.00', autocomplete: 'off' });
  const stmtDate = h('input', { class: 'input', type: 'date', value: todayISO() });
  const diffLine = h('p', { class: 'small', 'aria-live': 'polite' });
  const post = h('button', { class: 'btn btn-primary', type: 'submit', text: 'Post adjustment', disabled: true });
  const update = () => {
    let v = null;
    try { v = parseAmount(stmt.value, exp); } catch { /* shown on submit */ }
    if (v == null) { diffLine.textContent = ''; post.disabled = true; return; }
    const atDate = displayBalance(account, balances(repo, stmtDate.value).get(id) || 0);
    const diff = v - atDate;
    post.disabled = diff === 0;
    diffLine.textContent = diff === 0
      ? 'Matches. Nothing to adjust.'
      : `FinTrack shows ${money(atDate, account.currency, lk.currencies)} on that date. Difference: ${money(diff, account.currency, lk.currencies, { sign: 'always' })}. Check for missing transactions first; post an adjustment only for what you can’t find.`;
  };
  stmt.addEventListener('input', update);
  stmtDate.addEventListener('change', update);
  const recForm = h('form', { class: 'stack-sm', novalidate: true },
    h('div', { class: 'grid-2' },
      field({ label: owed ? 'Statement amount owed' : 'Statement balance', input: stmt }).el,
      field({ label: 'Statement date', input: stmtDate }).el),
    diffLine, h('div', {}, post));
  recForm.onsubmit = busy(post, async (e) => {
    e.preventDefault();
    try {
      await reconcile(repo, id, parseAmount(stmt.value, exp), stmtDate.value);
      toast('Balance adjusted to match your statement');
      ctx.rerender();
    } catch (ex) {
      diffLine.textContent = ex.message;
    }
  });

  mount(main, h('div', { class: 'stack' },
    h('section', { class: 'account-head' },
      h('div', {},
        h('p', { class: 'muted small', text: [ACCOUNT_TYPES[account.type]?.label, account.institution, account.archived ? 'Archived' : null].filter(Boolean).join(' · ') }),
        h('p', { class: 'amount amount-lg', text: money(current, account.currency, lk.currencies) }),
        owed && h('p', { class: 'muted small', text: current > 0 ? 'owed' : 'nothing owed' })),
      h('div', { class: 'btn-row' },
        h('a', { class: 'btn btn-secondary btn-sm', href: `#/accounts/${id}/edit` }, icon('edit'), 'Edit'))),
    h('details', { class: 'more card' }, h('summary', {}, icon('scale'), 'Reconcile with statement'), recForm),
    rows.length
      ? h('ul', { class: 'list' }, rows.map(({ tx, amount, balance }) => {
        const d = describeTx(tx, lk);
        return h('li', {},
          h('a', { class: 'list-item tx', href: `#/transactions/${tx.id}?return=accounts/${id}` },
            h('div', { class: 'grow' },
              h('div', { class: 'tx-title', text: d.title }),
              h('div', { class: 'tx-sub', text: `${formatDate(tx.date)} · ${d.subtitle}` })),
            h('div', { class: 'align-end' },
              h('div', { class: `amount ${amount > 0 ? 'tone-positive' : ''}`, text: money(owed ? -amount : amount, account.currency, lk.currencies, { sign: 'always' }) }),
              h('div', { class: 'tx-sub amount', text: money(displayBalance(account, balance), account.currency, lk.currencies) }))));
      }))
      : emptyState({ title: 'No transactions yet', body: 'Spending, income and transfers for this account will be listed here with a running balance.' })));
}

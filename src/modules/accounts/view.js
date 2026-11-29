// Accounts: grouped list, new/edit form, account page (UI_SPECIFICATION §3.5, §3.7).
import { h, mount, icon, field, busy } from '../../components/dom.js';
import { toast } from '../../components/feedback.js';
import { parseAmount, toInputString, MoneyError } from '../../core/money.js';
import { todayISO, formatDate, formatMonth, monthOf } from '../../core/dates.js';
import { ACCOUNT_TYPES, USER_ACCOUNT_TYPES, ACCOUNT_GROUPS, groupOf, isLoan, isSystemAccount } from '../../core/accounts.js';
import { displayBalance, registerRows } from '../../core/balances.js';
import { INTEREST_METHODS, payoffProjection, instalmentNumber } from '../../core/loans.js';
import {
  lookups, balances, cashPosition, saveAccount, setAccountArchived, reconcile, netWorthAt,
  addValuation, loanTermsFor, saveLoanTerms, validateLoanTerms, LedgerError
} from '../finance.js';
import { money, select, accountSelect, emptyState, describeTx } from '../ui.js';

export function renderAccounts(main, ctx) {
  const [first, second] = ctx.params.path;
  if (first === 'new') return renderAccountForm(main, ctx, null);
  if (first && second === 'edit') return renderAccountForm(main, ctx, first);
  if (first) return renderAccountPage(main, ctx, first);
  return renderList(main, ctx);
}

const subtitleOf = (a, item) => {
  const parts = [ACCOUNT_TYPES[a.type]?.label, a.institution];
  if (a.valuationMode === 'valuation') parts.push(item?.latest ? `valued ${formatDate(item.latest.date)}` : 'no statement yet');
  return parts.filter(Boolean).join(' · ');
};

function renderList(main, ctx) {
  const lk = lookups(ctx.repo);
  const today = todayISO();
  const sheet = netWorthAt(ctx.repo, today);
  const itemOf = new Map(sheet.items.map((i) => [i.account.id, i]));
  const all = [...lk.accounts.values()].filter((a) => !isSystemAccount(a)).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const active = all.filter((a) => !a.archived);
  const archived = all.filter((a) => a.archived);

  if (!all.length) {
    return mount(main, emptyState({
      ic: 'wallet', title: 'No accounts yet',
      body: 'Add each place you keep money (bank, cash, Touch ’n Go, credit cards) and what you owe or own (loans, EPF, property). Enter today’s figure and FinTrack tracks it from here.',
      action: h('a', { class: 'btn btn-primary', href: '#/accounts/new' }, icon('plus'), 'Add account')
    }));
  }

  const cash = cashPosition(ctx.repo, today);
  const row = (a) => {
    const item = itemOf.get(a.id);
    const shown = item?.native ?? 0;
    const owed = a.class === 'liability';
    return h('li', {},
      h('a', { class: 'list-item', href: `#/accounts/${a.id}` },
        h('div', { class: 'grow' },
          h('div', { class: 'tx-title', text: a.name }),
          h('div', { class: 'tx-sub', text: subtitleOf(a, item) })),
        h('div', { class: 'align-end' },
          h('div', { class: `amount ${!owed && shown < 0 ? 'tone-negative' : ''}`, text: money(shown, a.currency, lk.currencies) }),
          owed && shown > 0 && h('div', { class: 'tx-sub', text: 'owed' }),
          a.currency !== 'MYR' && item?.base != null && h('div', { class: 'tx-sub', text: `≈ ${money(item.base, 'MYR', lk.currencies)}` }),
          item && item.base == null && shown !== 0 && h('div', { class: 'tx-sub tone-warning', text: 'no FX rate' }))));
  };

  const groups = ACCOUNT_GROUPS.map(([g, label]) => {
    const list = active.filter((a) => groupOf(a) === g);
    if (!list.length) return null;
    const subtotal = list.reduce((s, a) => s + (itemOf.get(a.id)?.base || 0), 0);
    return h('section', {},
      h('div', { class: 'group-head' }, h('h2', { text: label }), h('span', { class: 'amount muted', text: money(subtotal, 'MYR', lk.currencies) })),
      h('ul', { class: 'list' }, list.map(row)));
  });

  mount(main, h('div', { class: 'stack' },
    h('div', { class: 'row-between' },
      h('p', {}, h('span', { class: 'muted', text: 'Available cash ' }), h('strong', { class: 'amount', text: money(cash.total, 'MYR', lk.currencies) })),
      h('a', { class: 'btn btn-secondary btn-sm', href: '#/accounts/new' }, icon('plus'), 'Add account')),
    sheet.missing.length > 0 && h('div', { class: 'alert alert-warning' }, icon('alert'),
      h('p', { class: 'grow', text: `${sheet.missing.map((a) => a.name).join(', ')} not included in totals: no exchange rate for ${[...new Set(sheet.missing.map((a) => a.currency))].join(', ')}.` }),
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
  const prevTerms = prev ? loanTermsFor(repo, prev.id) : null;
  ctx.setTitle(prev ? `Edit ${prev.name}` : 'New account');
  const initialType = prev?.type || ctx.params.query.get('type') || 'bank';

  const name = h('input', { class: 'input', value: prev?.name || '', maxlength: 60, autocomplete: 'off', placeholder: 'e.g. Maybank Savings' });
  const types = { ...USER_ACCOUNT_TYPES, ...(prev && !USER_ACCOUNT_TYPES[prev.type] ? { [prev.type]: ACCOUNT_TYPES[prev.type] } : {}) };
  const type = select(Object.entries(types).map(([k, d]) => [k, d.label]), initialType);
  // Coins (BTC/ETH) stay hidden unless an account already uses them.
  const currency = select([...lk.currencies.values()].filter((c) => c.exponent === 2 || c.code === prev?.currency).map((c) => [c.code, `${c.code} · ${c.name}`]), prev?.currency || 'MYR');
  const liquid = h('input', { type: 'checkbox', checked: prev ? prev.liquid : ACCOUNT_TYPES[initialType].liquid });
  const institution = h('input', { class: 'input', value: prev?.institution || '', maxlength: 60, placeholder: 'Bank or provider (optional)' });
  const opening = h('input', { class: 'input', inputmode: 'decimal', placeholder: '0.00', autocomplete: 'off' });
  const openingDate = h('input', { class: 'input', type: 'date', value: todayISO() });
  const openingField = field({ label: 'Balance today', input: opening });
  const liquidRow = h('label', { class: 'check' }, liquid, h('span', {}, 'Counts as available cash',
    h('span', { class: 'field-hint block', text: 'Money you can spend this week. Usually yes for bank, cash and e-wallets.' })));
  const err = h('div', { class: 'form-error', role: 'alert' });

  // Loan terms (only for loan types)
  const rate = h('input', { class: 'input', inputmode: 'decimal', placeholder: '4.20', value: prevTerms?.annualRatePct || '' });
  const instalment = h('input', { class: 'input', inputmode: 'decimal', placeholder: '0.00', value: prevTerms?.instalmentMinor ? toInputString(prevTerms.instalmentMinor) : '' });
  const payDay = h('input', { class: 'input', type: 'number', min: 1, max: 31, placeholder: 'e.g. 5', value: prevTerms?.paymentDay || '' });
  const method = select(Object.entries(INTEREST_METHODS), prevTerms?.interestMethod || (initialType === 'car_loan' ? 'flat' : 'reducing_balance_daily'));
  const payFrom = accountSelect(lk.accounts, prevTerms?.paymentAccountId || '', { placeholder: 'Paid from (optional)', filter: (a) => a.class === 'asset' && a.valuationMode === 'ledger' });
  const securedOn = accountSelect(lk.accounts, prev?.linkedAssetAccountId || '', { placeholder: 'Not secured on a property', filter: (a) => a.type === 'property' });
  const principal = h('input', { class: 'input', inputmode: 'decimal', placeholder: '0.00', value: prevTerms?.principalMinor ? toInputString(prevTerms.principalMinor) : '' });
  const term = h('input', { class: 'input', type: 'number', min: 1, max: 600, placeholder: 'months', value: prevTerms?.termMonths || '' });
  const start = h('input', { class: 'input', type: 'date', value: prevTerms?.startDate || '' });
  const flatFields = h('div', { class: 'stack-sm' },
    h('p', { class: 'field-hint', text: 'Flat-rate loans need the original amount, term and first payment month to split interest correctly.' }),
    h('div', { class: 'grid-2' }, field({ label: 'Original loan amount', input: principal }).el, field({ label: 'Term (months)', input: term }).el),
    field({ label: 'First instalment date', input: start }).el);
  const loanBox = h('fieldset', { class: 'card stack-sm loan-box' },
    h('legend', { text: 'Loan terms' }),
    h('div', { class: 'grid-2' }, field({ label: 'Interest rate (% a year)', input: rate }).el, field({ label: 'Monthly instalment', input: instalment }).el),
    h('div', { class: 'grid-2' }, field({ label: 'Payment day', input: payDay }).el, field({ label: 'Paid from', input: payFrom }).el),
    field({ label: 'Interest method', input: method }).el,
    field({ label: 'Secured on', input: securedOn, hint: 'Link a mortgage to its property to see the property’s equity.' }).el,
    flatFields);

  const sync = () => {
    const def = ACCOUNT_TYPES[type.value];
    const label = def.class === 'liability' ? 'Amount owed today' : def.mode === 'valuation' ? 'Current value' : 'Balance today';
    const hint = def.class === 'liability' ? 'The outstanding balance on your latest statement or app.'
      : def.mode === 'valuation' ? 'From your latest statement (EPF i-Akaun) or a fair estimate. Update it any time.'
      : def.mode === 'holdings' ? 'Cash sitting in the account. Record shares and coins you hold under Investments.'
      : 'What the account holds right now.';
    openingField.el.querySelector('label').textContent = label;
    openingField.hint.textContent = hint;
    liquidRow.hidden = def.class === 'liability' || def.mode !== 'ledger';
    loanBox.hidden = !def.loan;
    flatFields.hidden = method.value !== 'flat';
  };
  type.addEventListener('change', () => {
    liquid.checked = ACCOUNT_TYPES[type.value].liquid;
    if (ACCOUNT_TYPES[type.value].loan) method.value = type.value === 'car_loan' ? 'flat' : 'reducing_balance_daily';
    sync();
  });
  method.addEventListener('change', sync);

  const save = h('button', { class: 'btn btn-primary btn-block', type: 'submit', text: prev ? 'Save' : 'Add account' });
  const form = h('form', { class: 'tx-form', novalidate: true },
    field({ label: 'Name', input: name }).el,
    field({ label: 'Type', input: type }).el,
    field({ label: 'Currency', input: currency, hint: prev ? 'Fixed once the account has transactions.' : '' }).el,
    field({ label: 'Institution', input: institution }).el,
    liquidRow,
    !prev && openingField.el,
    !prev && field({ label: 'As of', input: openingDate }).el,
    loanBox,
    err,
    h('div', { class: 'form-actions' }, save,
      prev && h('div', { class: 'btn-row secondary-actions' },
        h('button', { class: 'btn btn-secondary', type: 'button', text: prev.archived ? 'Unarchive' : 'Archive',
          onClick: async () => {
            await setAccountArchived(repo, prev.id, !prev.archived);
            toast(prev.archived ? 'Account restored' : 'Account archived. History is kept.');
            ctx.navigate('#/accounts');
          } }))));
  sync();

  form.onsubmit = busy(save, async (e) => {
    e.preventDefault();
    err.textContent = '';
    try {
      const cur = lk.currencies.get(currency.value);
      const loanTerms = ACCOUNT_TYPES[type.value].loan ? {
        annualRatePct: rate.value, instalmentMinor: parseAmount(instalment.value, cur.exponent) || 0, paymentDay: payDay.value,
        interestMethod: method.value, paymentAccountId: payFrom.value,
        principalMinor: parseAmount(principal.value, cur.exponent) || 0, termMonths: term.value, startDate: start.value
      } : null;
      if (loanTerms) validateLoanTerms(loanTerms); // before creating anything
      const account = await saveAccount(repo, {
        id: prev?.id, name: name.value, type: type.value, currency: currency.value, liquid: liquid.checked && !liquidRow.hidden,
        institution: institution.value, openingMinor: prev ? 0 : parseAmount(opening.value, cur.exponent) || 0, openingDate: openingDate.value,
        linkedAssetAccountId: securedOn.value || null
      });
      if (loanTerms) await saveLoanTerms(repo, account.id, loanTerms);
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

function renderAccountPage(main, ctx, id) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const account = repo.get('accounts', id);
  if (!account) return mount(main, emptyState({ title: 'Account not found', action: h('a', { class: 'btn btn-secondary', href: '#/accounts' }, 'All accounts') }));
  ctx.setTitle(account.name);

  const today = todayISO();
  const item = netWorthAt(repo, today).items.find((i) => i.account.id === id);
  const current = item?.native ?? 0;
  const exp = lk.currencies.get(account.currency)?.exponent ?? 2;
  const owed = account.class === 'liability';
  const rows = registerRows(repo.all('transactions'), id).reverse();
  const fmt = (v) => money(v, account.currency, lk.currencies);

  const head = h('section', { class: 'account-head' },
    h('div', {},
      h('p', { class: 'muted small', text: [ACCOUNT_TYPES[account.type]?.label, account.institution, account.archived ? 'Archived' : null].filter(Boolean).join(' · ') }),
      h('p', { class: 'amount amount-lg', text: fmt(current) }),
      owed && h('p', { class: 'muted small', text: current > 0 ? 'owed' : 'nothing owed' }),
      account.valuationMode === 'holdings' && h('p', { class: 'muted small', text: `Cash ${fmt(balances(repo, today).get(id) || 0)} + investments` })),
    h('div', { class: 'btn-row' },
      account.valuationMode === 'holdings' && h('a', { class: 'btn btn-secondary btn-sm', href: `#/investments?account=${id}` }, icon('chart'), 'Portfolio'),
      h('a', { class: 'btn btn-secondary btn-sm', href: `#/accounts/${id}/edit` }, icon('edit'), 'Edit')));

  const panels = [];
  if (isLoan(account)) panels.push(loanPanel(repo, lk, account, current));
  if (account.valuationMode === 'valuation') panels.push(valuationPanel(ctx, lk, account, item));
  else panels.push(h('details', { class: 'more card' }, h('summary', {}, icon('scale'), 'Reconcile with statement'), reconcileForm(ctx, lk, account, exp)));

  mount(main, h('div', { class: 'stack' },
    head,
    ...panels,
    h('div', { class: 'group-head' }, h('h2', { text: account.valuationMode === 'valuation' ? 'Money in and out' : 'Transactions' })),
    rows.length
      ? h('ul', { class: 'list' }, rows.map(({ tx, amount, balance }) => {
        const d = describeTx(tx, lk);
        return h('li', {},
          h('a', { class: 'list-item tx', href: `#/transactions/${tx.id}?return=accounts/${id}` },
            h('div', { class: 'grow' },
              h('div', { class: 'tx-title', text: d.title }),
              h('div', { class: 'tx-sub', text: `${formatDate(tx.date)} · ${d.subtitle}` })),
            h('div', { class: 'align-end' },
              h('div', { class: `amount ${amount > 0 && !owed ? 'tone-positive' : ''}`, text: money(owed ? -amount : amount, account.currency, lk.currencies, { sign: 'always' }) }),
              account.valuationMode === 'ledger' && h('div', { class: 'tx-sub amount', text: fmt(displayBalance(account, balance)) }))));
      }))
      : emptyState({ title: 'No transactions yet', body: owed ? 'Payments you record will reduce what you owe.' : 'Money moving in and out of this account will be listed here.' })));
}

function loanPanel(repo, lk, account, owedNow) {
  const terms = loanTermsFor(repo, account.id);
  const fmt = (v) => money(v, account.currency, lk.currencies);
  const projection = terms ? payoffProjection({ outstanding: owedNow, terms, fromMonth: monthOf(todayISO()) }) : null;
  const pay = h('a', { class: 'btn btn-primary btn-sm', href: `#/transactions/new?type=debt&to=${account.id}${terms?.paymentAccountId ? `&account=${terms.paymentAccountId}` : ''}&return=accounts/${account.id}` }, icon('plus'), 'Record payment');
  if (!terms || !terms.instalmentMinor) {
    return h('section', { class: 'card stack-sm' },
      h('p', { text: 'Add the interest rate and monthly instalment to see when this loan is paid off and to split each payment into principal and interest.' }),
      h('div', { class: 'btn-row' }, h('a', { class: 'btn btn-secondary btn-sm', href: `#/accounts/${account.id}/edit`, text: 'Add loan terms' }), pay));
  }
  return h('section', { class: 'card stack-sm' },
    h('dl', { class: 'kv' },
      h('dt', { text: 'Interest rate' }), h('dd', { text: `${terms.annualRatePct}% a year` }),
      h('dt', { text: 'Instalment' }), h('dd', { text: `${fmt(terms.instalmentMinor)}${terms.paymentDay ? ` on day ${terms.paymentDay}` : ''}` }),
      terms.termMonths > 0 && terms.startDate && h('dt', { text: 'Progress' }),
      terms.termMonths > 0 && terms.startDate && h('dd', { text: `Instalment ${Math.min(terms.termMonths, Math.max(1, instalmentNumber(terms, todayISO())))} of ${terms.termMonths}` }),
      h('dt', { text: 'Paid off' }), h('dd', { text: projection?.neverPaysOff ? 'Never at this instalment' : projection?.payoffMonth ? `${formatMonth(projection.payoffMonth)} (${projection.months} months)` : '—' }),
      h('dt', { text: 'Interest still to pay' }), h('dd', { text: projection && !projection.neverPaysOff ? `≈ ${fmt(projection.totalInterest)}` : '—' })),
    projection?.neverPaysOff && h('p', { class: 'small tone-warning', text: 'The instalment doesn’t cover the monthly interest. Check the rate and instalment.' }),
    h('p', { class: 'field-hint', text: 'Projection assumes the rate stays the same and you pay the instalment every month.' }),
    h('div', {}, pay));
}

function valuationPanel(ctx, lk, account, item) {
  const repo = ctx.repo;
  const exp = lk.currencies.get(account.currency)?.exponent ?? 2;
  const history = repo.all('valuations').filter((v) => v.accountId === account.id).sort((a, b) => b.date.localeCompare(a.date));
  const value = h('input', { class: 'input', inputmode: 'decimal', placeholder: '0.00', autocomplete: 'off' });
  const date = h('input', { class: 'input', type: 'date', value: todayISO() });
  const source = h('input', { class: 'input', maxlength: 60, placeholder: account.type === 'epf' ? 'e.g. i-Akaun' : 'e.g. bank valuation, estimate' });
  const valueField = field({ label: 'Value', input: value, hint: 'A new statement value changes net worth only. It isn’t income.' });
  const save = h('button', { class: 'btn btn-primary btn-sm', type: 'submit', text: 'Save value' });
  const form = h('form', { class: 'stack-sm', novalidate: true },
    h('div', { class: 'grid-2' }, valueField.el, field({ label: 'Date', input: date }).el),
    field({ label: 'Source', input: source }).el,
    h('div', {}, save));
  form.onsubmit = busy(save, async (e) => {
    e.preventDefault();
    try {
      const v = parseAmount(value.value, exp);
      if (v == null) throw new LedgerError('Enter the value');
      await addValuation(repo, { accountId: account.id, date: date.value, valueMinor: v, source: source.value });
      toast('Value updated');
      ctx.rerender();
    } catch (ex) {
      valueField.hint.textContent = ex.message;
      valueField.hint.className = 'field-hint error';
    }
  });
  return h('section', { class: 'card stack-sm' },
    h('h2', { text: 'Update value' }),
    item?.latest && h('p', { class: 'small muted', text: `Last statement ${money(item.latest.valueMinor, account.currency, lk.currencies)} on ${formatDate(item.latest.date)}${item.native !== item.latest.valueMinor ? ', plus money moved in since' : ''}.` }),
    form,
    history.length > 0 && h('details', { class: 'more' }, h('summary', { text: `History (${history.length})` }),
      h('ul', { class: 'list' }, history.map((v) => h('li', {},
        h('div', { class: 'list-item' },
          h('div', { class: 'grow' }, h('div', { class: 'tx-title amount', text: money(v.valueMinor, account.currency, lk.currencies) }), h('div', { class: 'tx-sub', text: [formatDate(v.date), v.source].filter(Boolean).join(' · ') })),
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Delete value from ${v.date}`, onClick: async () => { await repo.remove('valuations', v.id); ctx.rerender(); } }, icon('trash'))))))));
}

// Reconcile inline: progressive disclosure instead of a modal.
function reconcileForm(ctx, lk, account, exp) {
  const repo = ctx.repo;
  const id = account.id;
  const owed = account.class === 'liability';
  const stmt = h('input', { class: 'input', inputmode: 'decimal', placeholder: '0.00', autocomplete: 'off' });
  const stmtDate = h('input', { class: 'input', type: 'date', value: todayISO() });
  const diffLine = h('p', { class: 'small', 'aria-live': 'polite' });
  const post = h('button', { class: 'btn btn-primary', type: 'submit', text: 'Post adjustment', disabled: true });
  const update = () => {
    let v = null;
    try { v = parseAmount(stmt.value, exp); } catch { /* shown on submit */ }
    if (v == null || !stmtDate.value) { diffLine.textContent = ''; post.disabled = true; return; }
    const atDate = displayBalance(account, balances(repo, stmtDate.value).get(id) || 0);
    const diff = v - atDate;
    post.disabled = diff === 0;
    diffLine.textContent = diff === 0
      ? 'Matches. Nothing to adjust.'
      : `FinTrack shows ${money(atDate, account.currency, lk.currencies)} on that date. Difference: ${money(diff, account.currency, lk.currencies, { sign: 'always' })}. Check for missing transactions first; post an adjustment only for what you can’t find.`;
  };
  stmt.addEventListener('input', update);
  stmtDate.addEventListener('change', update);
  const form = h('form', { class: 'stack-sm', novalidate: true },
    h('div', { class: 'grid-2' },
      field({ label: owed ? 'Statement amount owed' : account.valuationMode === 'holdings' ? 'Statement cash balance' : 'Statement balance', input: stmt }).el,
      field({ label: 'Statement date', input: stmtDate }).el),
    diffLine, h('div', {}, post));
  form.onsubmit = busy(post, async (e) => {
    e.preventDefault();
    try {
      await reconcile(repo, id, parseAmount(stmt.value, exp), stmtDate.value);
      toast('Balance adjusted to match your statement');
      ctx.rerender();
    } catch (ex) {
      diffLine.textContent = ex.message;
    }
  });
  return form;
}

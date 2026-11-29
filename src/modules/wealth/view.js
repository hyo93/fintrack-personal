// Wealth: net worth, monthly value update, investments portfolio, trade entry (UI_SPECIFICATION §3.7–3.8).
import { h, mount, icon, field, busy } from '../../components/dom.js';
import { toast } from '../../components/feedback.js';
import { parseAmount, MoneyError } from '../../core/money.js';
import { todayISO, formatDate, diffDays } from '../../core/dates.js';
import { ACCOUNT_GROUPS, groupOf } from '../../core/accounts.js';
import { formatDecimal, parseDecimal, lineValue } from '../../core/decimal.js';
import { computeHoldings } from '../../core/holdings.js';
import { isLive } from '../../core/ledger.js';
import {
  lookups, netWorthAt, holdingRows, addValuation, addPrice, saveInstrument, saveTrade, ASSET_CLASSES, LedgerError,
  propertyEquity
} from '../finance.js';
import { liquidityTier } from '../../core/position.js';
import { money, select, accountSelect, emptyState, segmented } from '../ui.js';

const pct = (part, whole) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : '—');

// ------------------------------------------------------------------ overview

export function renderWealth(main, ctx) {
  if (ctx.params.path[0] === 'update') return renderUpdate(main, ctx);
  const repo = ctx.repo;
  const lk = lookups(repo);
  const sheet = netWorthAt(repo);
  const fmt = (v) => money(v, 'MYR', lk.currencies);
  const live = sheet.items.filter((i) => !i.account.archived && i.base != null && i.native !== 0);

  if (!lk.accounts.size) {
    return mount(main, emptyState({
      ic: 'wealth', title: 'See your whole picture',
      body: 'Net worth is everything you own (cash, investments, EPF, property) minus everything you owe (loans, cards). Add your accounts to see it.',
      action: h('a', { class: 'btn btn-primary', href: '#/accounts/new' }, icon('plus'), 'Add account')
    }));
  }

  // A statement value (or the opening value when there's none yet) older than ~a quarter is worth refreshing.
  const today = todayISO();
  const stale = sheet.items.filter((i) => i.account.valuationMode === 'valuation' && !i.account.archived &&
    diffDays(i.latest?.date || i.account.openingDate || today, today) > 95);
  const staleHoldings = sheet.holdings.filter((r) => r.qty > 0n && r.stale);

  const groupSection = (cls, title, total) => {
    const groups = ACCOUNT_GROUPS.map(([g, label]) => {
      const items = live.filter((i) => i.account.class === cls && groupOf(i.account) === g);
      if (!items.length) return null;
      const sub = items.reduce((s, i) => s + i.base, 0);
      return h('li', {},
        h('a', { class: 'list-item', href: g === 'invest' ? '#/investments' : `#/accounts${items.length === 1 ? `/${items[0].account.id}` : ''}` },
          h('div', { class: 'grow' },
            h('div', { class: 'tx-title', text: label }),
            h('div', { class: 'tx-sub', text: items.map((i) => i.account.name).join(', ') })),
          h('div', { class: 'align-end' },
            h('div', { class: 'amount', text: fmt(sub) }),
            h('div', { class: 'tx-sub', text: pct(sub, total) }))));
    }).filter(Boolean);
    return h('section', {},
      h('div', { class: 'group-head' }, h('h2', { text: title }), h('span', { class: 'amount', text: fmt(total) })),
      groups.length ? h('ul', { class: 'list' }, groups) : h('p', { class: 'muted small', text: cls === 'asset' ? 'No assets yet.' : 'Nothing owed.' }));
  };

  // Proportion bar: assets vs liabilities (accessible text alongside).
  const total = sheet.assets + sheet.liabilities;
  const bar = h('div', { class: 'nw-bar', role: 'img', 'aria-label': `Assets ${fmt(sheet.assets)}, liabilities ${fmt(sheet.liabilities)}` },
    h('span', { class: 'nw-assets' }), h('span', { class: 'nw-liab' }));
  bar.children[0].style.flexGrow = String(total ? sheet.assets / total : 1);
  bar.children[1].style.flexGrow = String(total ? sheet.liabilities / total : 0);

  mount(main, h('div', { class: 'stack' },
    h('section', { class: 'home-cash' },
      h('div', {},
        h('p', { class: 'muted small', text: 'Net worth' }),
        h('p', { class: `amount amount-xl ${sheet.netWorth < 0 ? 'tone-negative' : ''}`, text: fmt(sheet.netWorth) }),
        sheet.receivables > 0 && h('p', { class: 'small muted', text: `${fmt(sheet.netWorthInclReceivables)} including ${fmt(sheet.receivables)} owed to you` })),
      h('a', { class: 'btn btn-secondary btn-sm', href: '#/wealth/update' }, icon('edit'), 'Update values')),
    bar,
    sheet.missing.length > 0 && h('div', { class: 'alert alert-warning' }, icon('alert'),
      h('p', { class: 'grow', text: `Not counted: ${sheet.missing.map((a) => a.name).join(', ')} (no exchange rate).` }),
      h('a', { class: 'btn btn-text', href: '#/fx', text: 'Add rate' })),
    (stale.length > 0 || staleHoldings.length > 0) && h('div', { class: 'alert alert-warning' }, icon('alert'),
      h('p', { class: 'grow', text: `Some values are out of date: ${[...stale.map((i) => i.account.name), ...staleHoldings.map((r) => r.instrument.symbol)].join(', ')}.` }),
      h('a', { class: 'btn btn-text', href: '#/wealth/update', text: 'Update' })),
    propertySection(repo, lk, fmt, sheet),
    groupSection('asset', 'What you own', sheet.assets),
    groupSection('liability', 'What you owe', sheet.liabilities),
    h('p', { class: 'small muted', text: 'Price and statement updates change net worth but never count as income. Savings goals are a view of these accounts, not extra money.' })));
}

// How much of net worth is property, and how much of each property you actually own.
function propertySection(repo, lk, fmt, sheet) {
  const rows = propertyEquity(repo, todayISO(), sheet);
  if (!rows.length) return null;
  const cash = sheet.items.filter((i) => liquidityTier(i.account) === 1 && i.base != null).reduce((s, i) => s + i.base, 0);
  const liquidShare = sheet.assets ? cash / sheet.assets : 0;
  const propShare = sheet.assets ? rows.reduce((s, r) => s + r.value, 0) / sheet.assets : 0;
  return h('section', { class: 'stack-sm' },
    h('div', { class: 'group-head' }, h('h2', { text: 'Property' }),
      h('span', { class: 'tx-sub', text: `${Math.round(propShare * 100)}% of what you own · cash ${Math.round(liquidShare * 100)}%` })),
    h('ul', { class: 'list' }, rows.map((r) => h('li', {},
      h('a', { class: 'list-item', href: `#/accounts/${r.property.id}` },
        h('div', { class: 'grow' },
          h('div', { class: 'tx-title', text: r.property.name }),
          h('div', { class: 'tx-sub', text: r.loans.length ? `Value ${fmt(r.value)} − ${r.loans.map((l) => l.account.name).join(', ')} ${fmt(r.owed)}${r.ltv != null ? ` · loan ${Math.round(r.ltv * 100)}% of value` : ''}` : `Value ${fmt(r.value)} · link its mortgage under Accounts → loan → Edit` })),
        h('div', { class: 'align-end' }, h('div', { class: `amount ${r.equity < 0 ? 'tone-negative' : ''}`, text: fmt(r.equity) }), h('div', { class: 'tx-sub', text: 'equity' })))))));
}

// ------------------------------------------------------------------ monthly update screen

function renderUpdate(main, ctx) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  ctx.setTitle('Update values');
  const today = todayISO();
  const sheet = netWorthAt(repo, today);
  const valued = sheet.items.filter((i) => i.account.valuationMode === 'valuation' && !i.account.archived);
  const held = holdingRows(repo, today).filter((r) => r.qty > 0n);
  const date = h('input', { class: 'input', type: 'date', value: today, 'aria-label': 'Date of these values' });
  const inputs = [];

  const valRow = (i) => {
    const input = h('input', { class: 'input budget-input', inputmode: 'decimal', placeholder: money(i.native, i.account.currency, lk.currencies).replace(/^\S+\s/, ''), 'aria-label': `New value for ${i.account.name}` });
    inputs.push({ kind: 'valuation', item: i, input });
    return h('li', { class: 'budget-row' }, h('div', { class: 'budget-main' },
      h('div', { class: 'grow' }, h('div', { class: 'tx-title', text: i.account.name }),
        h('div', { class: 'tx-sub', text: i.latest ? `${money(i.latest.valueMinor, i.account.currency, lk.currencies)} on ${formatDate(i.latest.date)}` : 'No statement yet' })),
      input));
  };
  const priceRow = (r) => {
    const input = h('input', { class: 'input budget-input', inputmode: 'decimal', placeholder: r.price?.price || 'price', 'aria-label': `New price for ${r.instrument.symbol}` });
    inputs.push({ kind: 'price', row: r, input });
    return h('li', { class: 'budget-row' }, h('div', { class: 'budget-main' },
      h('div', { class: 'grow' }, h('div', { class: 'tx-title', text: `${r.instrument.symbol} · ${r.instrument.name}` }),
        h('div', { class: 'tx-sub', text: r.price ? `${r.instrument.currency} ${r.price.price} on ${formatDate(r.price.date)}` : 'No price yet: valued at cost' })),
      input));
  };

  if (!valued.length && !held.length) {
    return mount(main, emptyState({
      ic: 'edit', title: 'Nothing to update yet',
      body: 'EPF, property and investment holdings appear here so you can refresh their values in a couple of minutes each month.',
      action: h('a', { class: 'btn btn-primary', href: '#/accounts/new?type=epf' }, icon('plus'), 'Add EPF account')
    }));
  }

  const save = h('button', { class: 'btn btn-primary btn-block', type: 'submit', text: 'Save values' });
  const err = h('div', { class: 'form-error', role: 'alert' });
  const form = h('form', { class: 'tx-form', novalidate: true },
    h('p', { class: 'muted small', text: 'Type only the values that changed. Leave the rest blank.' }),
    field({ label: 'Values as of', input: date }).el,
    valued.length > 0 && h('section', { class: 'stack-sm' }, h('h2', { class: 'label', text: 'Statements' }), h('ul', { class: 'list' }, valued.map(valRow))),
    held.length > 0 && h('section', { class: 'stack-sm' }, h('h2', { class: 'label', text: 'Prices per unit' }), h('ul', { class: 'list' }, held.map(priceRow))),
    err,
    h('div', { class: 'form-actions' }, save));
  form.onsubmit = busy(save, async (e) => {
    e.preventDefault();
    err.textContent = '';
    let n = 0;
    try {
      for (const x of inputs) {
        const text = x.input.value.trim();
        if (!text) continue;
        if (x.kind === 'valuation') {
          const v = parseAmount(text, lk.currencies.get(x.item.account.currency)?.exponent ?? 2);
          if (v == null) throw new LedgerError(`“${text}” isn’t a value for ${x.item.account.name}`);
          await addValuation(repo, { accountId: x.item.account.id, date: date.value, valueMinor: v, source: 'Monthly update' });
        } else {
          await addPrice(repo, { instrumentId: x.row.instrumentId, date: date.value, price: text.replace(/,/g, ''), source: 'Monthly update' });
        }
        n++;
      }
      toast(n ? `Updated ${n} value${n > 1 ? 's' : ''}` : 'Nothing changed');
      ctx.navigate('#/wealth');
    } catch (ex) {
      if (ex instanceof LedgerError || ex instanceof MoneyError) err.textContent = ex.message; else throw ex;
    }
  });
  mount(main, form);
}

// ------------------------------------------------------------------ investments

export function renderInvestments(main, ctx) {
  if (ctx.params.path[0] === 'trade') return renderTradeForm(main, ctx);
  const repo = ctx.repo;
  const lk = lookups(repo);
  const filter = ctx.params.query.get('account');
  const invAccounts = [...lk.accounts.values()].filter((a) => a.valuationMode === 'holdings' && !a.archived);
  if (!invAccounts.length) {
    return mount(main, emptyState({
      ic: 'chart', title: 'No investment accounts',
      body: 'Add a brokerage account (Rakuten Trade, Moomoo, IBKR…) or a crypto wallet, then record what you bought.',
      action: h('a', { class: 'btn btn-primary', href: '#/accounts/new?type=brokerage' }, icon('plus'), 'Add investment account')
    }));
  }

  const today = todayISO();
  const year = today.slice(0, 4);
  const rows = holdingRows(repo, today).filter((r) => (!filter || r.accountId === filter) && (r.qty > 0n || r.realised !== 0));
  // Realised this year = realised now − realised at last year end.
  const { currencies } = lk;
  const exponentOf = (tx) => currencies.get(lk.accounts.get(tx.entry.accountId)?.currency)?.exponent ?? 2;
  const lastYear = computeHoldings(repo.all('transactions'), { asOf: `${Number(year) - 1}-12-31`, exponentOf });
  const toMyr = (minor, cur) => lk.toBase(minor, cur, today)?.baseMinor ?? 0;

  let mv = 0;
  let cost = 0;
  let realisedYtd = 0;
  for (const r of rows) {
    if (r.qty > 0n) { mv += toMyr(r.marketValue, r.currency); cost += toMyr(r.cost, r.currency); }
    realisedYtd += toMyr(r.realised - (lastYear.get(`${r.accountId}|${r.instrumentId}`)?.realised || 0), r.currency);
  }
  const dividends = repo.all('transactions')
    .filter((t) => isLive(t) && t.date.startsWith(year))
    .flatMap((t) => t.postings).filter((p) => p.categoryId === 'cat-dividends')
    .reduce((s, p) => s - p.baseAmountMinor, 0);
  const fmt = (v) => money(v, 'MYR', lk.currencies);

  const holdingRow = (r) => {
    const mvMyr = toMyr(r.marketValue, r.currency);
    const unrealPct = r.cost ? (r.unrealised / r.cost) * 100 : 0;
    return h('li', {},
      h('div', { class: 'list-item holding' },
        h('div', { class: 'grow' },
          h('div', { class: 'tx-title', text: `${r.instrument.symbol}` }),
          h('div', { class: 'tx-sub', text: `${formatDecimal(r.qty)} × ${r.price ? `${r.currency} ${r.price.price}` : 'no price'}${r.stale === 'old' ? ` (${formatDate(r.price.date)})` : ''} · ${lk.accounts.get(r.accountId)?.name}` })),
        h('div', { class: 'align-end' },
          h('div', { class: 'amount', text: r.qty > 0n ? fmt(mvMyr) : 'Sold' }),
          r.qty > 0n && h('div', { class: `tx-sub amount ${r.unrealised < 0 ? 'tone-negative' : r.unrealised > 0 ? 'tone-positive' : ''}`, text: `${money(r.unrealised, r.currency, lk.currencies, { sign: 'always' })} (${unrealPct >= 0 ? '+' : ''}${unrealPct.toFixed(1)}%)` }),
          r.qty > 0n && h('div', { class: 'tx-sub', text: pct(mvMyr, mv) }))));
  };

  mount(main, h('div', { class: 'stack' },
    h('div', { class: 'row-between' },
      invAccounts.length > 1
        ? (() => { const s = accountSelect(new Map(invAccounts.map((a) => [a.id, a])), filter || '', { placeholder: 'All investment accounts', 'aria-label': 'Account' }); s.addEventListener('change', () => ctx.navigate(`#/investments${s.value ? `?account=${s.value}` : ''}`)); return s; })()
        : h('span', {}),
      h('a', { class: 'btn btn-primary btn-sm', href: `#/investments/trade${filter ? `?account=${filter}` : ''}` }, icon('plus'), 'Record trade')),
    h('dl', { class: 'summary-bar' },
      h('div', {}, h('dt', { text: 'Market value' }), h('dd', { class: 'amount', text: fmt(mv) })),
      h('div', {}, h('dt', { text: 'Unrealised' }), h('dd', { class: `amount ${mv - cost < 0 ? 'tone-negative' : 'tone-positive'}`, text: money(mv - cost, 'MYR', lk.currencies, { sign: 'always' }) })),
      h('div', {}, h('dt', { text: `Realised ${year}` }), h('dd', { class: 'amount', text: money(realisedYtd, 'MYR', lk.currencies, { sign: 'always' }) }))),
    dividends > 0 && h('p', { class: 'small muted', text: `Dividends received in ${year}: ${fmt(dividends)}. Record them as Income → Dividends into the brokerage account.` }),
    rows.length
      ? h('ul', { class: 'list' }, rows.sort((a, b) => toMyr(b.marketValue, b.currency) - toMyr(a.marketValue, a.currency)).map(holdingRow))
      : emptyState({ ic: 'chart', title: 'No holdings yet', body: 'Record a buy to start tracking. Move cash into the brokerage account first with a Transfer.' }),
    h('p', { class: 'small muted', text: 'Cost uses the weighted average method. Gains and losses are not income; they only change net worth. Update prices under Wealth → Update values.' })));
}

function renderTradeForm(main, ctx) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  ctx.setTitle('Record trade');
  const invAccounts = new Map([...lk.accounts].filter(([, a]) => a.valuationMode === 'holdings' && !a.archived));
  const state = { side: 'buy', accountId: ctx.params.query.get('account') || [...invAccounts.keys()][0] || '', instrumentId: '', newInst: false };
  const clientRequestId = globalThis.crypto.randomUUID();
  const form = h('form', { class: 'tx-form', novalidate: true });
  const err = h('div', { class: 'form-error', role: 'alert' });
  const values = { quantity: '', price: '', fees: '', date: todayISO(), symbol: '', name: '', assetClass: 'my_equity' };

  const draw = () => {
    const account = lk.accounts.get(state.accountId);
    const cur = account?.currency || 'MYR';
    const exp = lk.currencies.get(cur)?.exponent ?? 2;
    const instruments = repo.all('instruments').filter((i) => i.currency === cur).sort((a, b) => a.symbol.localeCompare(b.symbol));
    const heldHere = state.side === 'sell'
      ? holdingRows(repo).filter((r) => r.accountId === state.accountId && r.qty > 0n).map((r) => r.instrumentId)
      : null;
    const choices = heldHere ? instruments.filter((i) => heldHere.includes(i.id)) : instruments;

    const acc = accountSelect(invAccounts, state.accountId, { placeholder: 'Choose account' });
    acc.addEventListener('change', () => { state.accountId = acc.value; state.instrumentId = ''; draw(); });
    const inst = select([['', choices.length ? 'Choose…' : state.side === 'sell' ? 'Nothing held in this account' : 'No instruments yet'], ...choices.map((i) => [i.id, `${i.symbol} · ${i.name}`]), ...(state.side === 'buy' ? [['__new', '+ New instrument…']] : [])], state.newInst ? '__new' : state.instrumentId);
    inst.addEventListener('change', () => { state.newInst = inst.value === '__new'; state.instrumentId = state.newInst ? '' : inst.value; draw(); });

    const input = (key, attrs) => {
      const el = h('input', { class: 'input', value: values[key], ...attrs });
      el.addEventListener('input', () => { values[key] = el.value; updateTotal(); });
      return el;
    };
    const totalLine = h('p', { class: 'amount', 'aria-live': 'polite' });
    const updateTotal = () => {
      try {
        const q = parseDecimal(values.quantity || '0');
        const gross = lineValue(q, values.price || '0', exp);
        const fees = parseAmount(values.fees, exp) || 0;
        totalLine.textContent = `${state.side === 'buy' ? 'Total cost' : 'Proceeds'} ${money(state.side === 'buy' ? gross + fees : gross - fees, cur, lk.currencies)}`;
      } catch { totalLine.textContent = ''; }
    };

    mount(form,
      segmented([['buy', 'Buy'], ['sell', 'Sell']], state.side, (v) => { state.side = v; state.newInst = false; draw(); }, 'Buy or sell'),
      field({ label: 'Account', input: acc }).el,
      field({ label: 'Instrument', input: inst }).el,
      state.newInst && h('fieldset', { class: 'card stack-sm' },
        h('legend', { text: 'New instrument' }),
        h('div', { class: 'grid-2' },
          field({ label: 'Symbol', input: input('symbol', { placeholder: cur === 'MYR' ? '1155.KL' : 'VOO', autocapitalize: 'characters', maxlength: 20 }) }).el,
          field({ label: 'Name', input: input('name', { placeholder: cur === 'MYR' ? 'Maybank' : 'Vanguard S&P 500', maxlength: 60 }) }).el),
        field({ label: 'Type', input: (() => { const s = select(Object.entries(ASSET_CLASSES), values.assetClass); s.addEventListener('change', () => { values.assetClass = s.value; }); return s; })() }).el,
        h('p', { class: 'field-hint', text: `Quoted in ${cur}, the account’s currency.` })),
      h('div', { class: 'grid-2' },
        field({ label: 'Quantity (units)', input: input('quantity', { inputmode: 'decimal', placeholder: cur === 'MYR' ? '100' : '1.5' }) }).el,
        field({ label: `Price per unit (${cur})`, input: input('price', { inputmode: 'decimal', placeholder: '0.00' }) }).el),
      h('div', { class: 'grid-2' },
        field({ label: 'Fees & charges', input: input('fees', { inputmode: 'decimal', placeholder: '0.00' }), hint: 'Brokerage, stamp duty, clearing' }).el,
        field({ label: 'Date', input: input('date', { type: 'date' }) }).el),
      totalLine,
      err,
      h('div', { class: 'form-actions' }, h('button', { class: 'btn btn-primary btn-block', type: 'submit', text: state.side === 'buy' ? 'Record buy' : 'Record sell' })));
    updateTotal();
    form.onsubmit = busy(form.querySelector('button[type=submit]'), submit);
  };

  async function submit(e) {
    e.preventDefault();
    err.textContent = '';
    try {
      const account = lk.accounts.get(state.accountId);
      if (!account) throw new LedgerError('Choose an account');
      let instrumentId = state.instrumentId;
      if (state.newInst) {
        const inst = await saveInstrument(repo, { symbol: values.symbol, name: values.name, assetClass: values.assetClass, currency: account.currency });
        instrumentId = inst.id;
      }
      const exp = lk.currencies.get(account.currency)?.exponent ?? 2;
      await saveTrade(repo, {
        accountId: account.id, instrumentId, side: state.side, quantity: values.quantity, price: values.price.replace(/,/g, ''),
        feesMinor: parseAmount(values.fees, exp) || 0, date: values.date, clientRequestId
      });
      toast(state.side === 'buy' ? 'Buy recorded' : 'Sell recorded');
      ctx.navigate(`#/investments?account=${account.id}`);
    } catch (ex) {
      if (ex instanceof LedgerError || ex instanceof MoneyError) err.textContent = ex.message; else throw ex;
    }
  }

  if (!invAccounts.size) return renderInvestments(main, { ...ctx, params: { path: [], query: new URLSearchParams() } });
  draw();
  mount(main, form);
}

// View helpers shared by Phase 03 screens.
import { h, icon } from '../components/dom.js';
import { formatAmount } from '../core/money.js';
import { addMonths, formatMonth } from '../core/dates.js';
import { TX_TYPES, SYSTEM_CATEGORY } from '../core/ledger.js';
import { isSystemAccount } from '../core/accounts.js';

export function money(minor, code, currencies, opts = {}) {
  const c = currencies.get(code) || { exponent: 2, symbol: code };
  return formatAmount(minor, { exponent: c.exponent, symbol: c.symbol, ...opts });
}

export function monthNav(month, onChange) {
  return h('div', { class: 'month-nav' },
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Previous month', onClick: () => onChange(addMonths(month, -1)) }, icon('chevron-left')),
    h('h2', { class: 'month-label', text: formatMonth(month) }),
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Next month', onClick: () => onChange(addMonths(month, 1)) }, icon('chevron')));
}

// options: [[value, label]] or [{ group, options: [[value, label]] }]
export function select(options, value, attrs = {}) {
  const opt = ([v, label]) => h('option', { value: v, selected: String(v) === String(value ?? '') }, label);
  return h('select', { class: 'input', ...attrs },
    options.map((o) => (Array.isArray(o) ? opt(o) : h('optgroup', { label: o.group }, o.options.map(opt)))));
}

export function accountSelect(accounts, value, { filter = () => true, placeholder = 'Choose account', ...attrs } = {}) {
  const list = [...accounts.values()].filter((a) => (!a.archived || a.id === value) && !isSystemAccount(a) && filter(a))
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  return select([['', placeholder], ...list.map((a) => [a.id, `${a.name}${a.currency !== 'MYR' ? ` (${a.currency})` : ''}`])], value, attrs);
}

// Parent/child grouping, archived hidden unless selected.
export function categoryOptions(categories, kind, value) {
  const list = [...categories.values()].filter((c) => c.kind === kind && !c.deleted && ((!c.archived && !c.hidden) || c.id === value));
  const roots = list.filter((c) => !c.parentId).sort((a, b) => a.name.localeCompare(b.name));
  const out = [];
  for (const r of roots) {
    out.push([r.id, r.name]);
    for (const child of list.filter((c) => c.parentId === r.id).sort((a, b) => a.name.localeCompare(b.name))) {
      out.push([child.id, `${r.name} › ${child.name}`]);
    }
  }
  return out;
}

export function emptyState({ ic = 'list', title, body, action }) {
  return h('div', { class: 'empty' }, icon(ic), h('h2', { text: title }), body && h('p', { text: body }), action);
}

export function segmented(options, value, onChange, label) {
  return h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': label },
    options.map(([v, text]) => h('button', {
      type: 'button', role: 'radio', 'aria-checked': String(v === value), class: v === value ? 'on' : '',
      onClick: () => onChange(v)
    }, text)));
}

export function progress(ratio, status) {
  const pct = Math.max(0, Math.min(1, ratio || 0)) * 100;
  const bar = h('div', { class: `progress progress-${status}`, role: 'img', 'aria-label': `${Math.round((ratio || 0) * 100)}% used` }, h('span', {}));
  bar.firstChild.style.width = `${pct}%`;
  return bar;
}

// How a transaction reads in lists: title, subtitle, signed amount in the main account's currency, tone.
export function describeTx(tx, lk) {
  const { accounts, categories } = lk;
  const accName = (id) => accounts.get(id)?.name || 'Deleted account';
  const catName = (id) => categories.get(id)?.name || 'Uncategorised';
  const accP = tx.postings.filter((p) => p.accountId);
  const catP = tx.postings.filter((p) => p.categoryId);
  const e = tx.entry || {};
  const main = accP.find((p) => p.accountId === e.accountId) || accP[0];
  const currency = main?.currency || 'MYR';
  let title = tx.description;
  let subtitle;
  let amount = main ? main.amountMinor : 0;
  let tone = 'neutral';

  switch (tx.type) {
    case 'expense':
    case 'income':
    case 'refund': {
      const names = catP.map((p) => catName(p.categoryId));
      const cats = names.length > 1 ? `Split · ${names.length} categories` : names[0];
      title ||= cats;
      subtitle = [accName(main?.accountId), tx.description ? cats : null, tx.type === 'refund' ? 'Refund' : null].filter(Boolean).join(' · ');
      tone = tx.type === 'expense' ? 'neutral' : 'positive';
      break;
    }
    case 'transfer':
    case 'card_payment':
    case 'loan_payment': {
      const from = accP.find((p) => p.amountMinor < 0);
      // An all-interest loan payment has no posting on the loan itself; the entry still names it.
      const to = accP.find((p) => p.amountMinor > 0) || (e.toAccountId ? { accountId: e.toAccountId } : undefined);
      title ||= `${accName(from?.accountId)} → ${accName(to?.accountId)}`;
      const interest = catP.find((p) => p.categoryId === SYSTEM_CATEGORY.interest);
      subtitle = [TX_TYPES[tx.type], tx.description ? `${accName(from?.accountId)} → ${accName(to?.accountId)}` : null,
        interest ? `interest ${money(interest.baseAmountMinor, 'MYR', lk.currencies)}` : null].filter(Boolean).join(' · ');
      amount = Math.abs(from?.amountMinor || 0);
      tone = 'transfer';
      break;
    }
    case 'trade': {
      const cash = accP.find((p) => p.subLedger !== 'securities');
      subtitle = `Investment · ${accName(cash?.accountId)}`;
      amount = cash?.amountMinor || 0;
      tone = 'transfer';
      break;
    }
    default:
      title ||= TX_TYPES[tx.type];
      subtitle = `${TX_TYPES[tx.type]} · ${accName(main?.accountId)}`;
      tone = 'muted';
  }
  return { title, subtitle, amount, currency, tone, void: tx.status === 'void' };
}

export function txRow(tx, lk, href = `#/transactions/${tx.id}`) {
  const d = describeTx(tx, lk);
  return h('li', {},
    h('a', { class: `list-item tx${d.void ? ' is-void' : ''}`, href },
      h('div', { class: 'grow' },
        h('div', { class: 'tx-title', text: d.title }),
        h('div', { class: 'tx-sub', text: d.subtitle })),
      d.void && h('span', { class: 'badge', text: 'Void' }),
      h('span', { class: `amount tone-${d.tone}`, text: money(d.amount, d.currency, lk.currencies, { sign: d.tone === 'positive' ? 'always' : 'auto' }) })));
}

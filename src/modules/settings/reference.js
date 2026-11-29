// Reference data screens: categories and FX rates.
import { h, mount, icon, field, busy } from '../../components/dom.js';
import { toast } from '../../components/feedback.js';
import { todayISO, formatDate } from '../../core/dates.js';
import { lookups, saveCategory, setCategoryArchived, addFxRate, LedgerError } from '../finance.js';
import { select, emptyState } from '../ui.js';
import { SPENDING_TYPES } from '../../database/migrations/003-personal-categories.js';

export function renderCategories(main, ctx) {
  const repo = ctx.repo;
  const cats = repo.all('categories');
  const editing = ctx.params.query.get('edit');

  const section = (kind, title, type) => {
    const list = cats.filter((c) => c.kind === kind && !c.system && !c.hidden && (!type || (c.spendingType || 'discretionary') === type)).sort((a, b) => a.name.localeCompare(b.name));
    // A sub-category whose parent sits in another type section is shown at the top level here.
    const ids = new Set(list.map((c) => c.id));
    const roots = list.filter((c) => !c.parentId || !ids.has(c.parentId));
    const ordered = roots.flatMap((r) => [r, ...list.filter((c) => c.parentId === r.id)]);
    const allRoots = cats.filter((c) => c.kind === kind && !c.system && !c.parentId);
    return h('section', { class: 'stack-sm' },
      h('div', { class: 'group-head' }, h('h2', { text: title })),
      h('ul', { class: 'list' },
        ordered.map((c) => (c.id === editing ? editRow(c, allRoots) : viewRow(c, ids))),
        h('li', {}, addRow(kind, allRoots, type))));
  };

  const viewRow = (c, ids) => h('li', {},
    h('a', { class: `list-item ${c.archived ? 'is-void' : ''}`, href: `#/categories?edit=${c.id}` },
      h('span', { class: `grow ${c.parentId && ids.has(c.parentId) ? 'indent' : ''}`, text: c.parentId && !ids.has(c.parentId) ? `${cats.find((x) => x.id === c.parentId)?.name || ''} › ${c.name}` : c.name }),
      c.kind === 'expense' && c.essential && h('span', { class: 'badge', text: 'In runway' }),
      c.archived && h('span', { class: 'badge', text: 'Archived' }),
      icon('edit')));

  const editRow = (c, roots) => {
    const name = h('input', { class: 'input', value: c.name, maxlength: 40, 'aria-label': 'Category name' });
    const hasChildren = cats.some((x) => x.parentId === c.id);
    const parent = select([['', 'No parent'], ...roots.filter((r) => r.id !== c.id).map((r) => [r.id, r.name])], c.parentId || '',
      { 'aria-label': 'Parent category', disabled: hasChildren, title: hasChildren ? 'Has sub-categories, so it stays top-level' : null });
    const type = select(Object.entries(SPENDING_TYPES), c.spendingType || 'discretionary', { 'aria-label': 'Spending type' });
    const save = h('button', { class: 'btn btn-primary btn-sm', type: 'submit', text: 'Save' });
    const form = h('form', { class: 'stack-sm edit-row', novalidate: true },
      name, parent,
      c.kind === 'expense' && type,
      c.kind === 'expense' && h('p', { class: 'field-hint', text: 'Fixed, essential and family-support spending counts in your monthly burn and runway.' }),
      h('div', { class: 'btn-row' }, save,
        h('a', { class: 'btn btn-secondary btn-sm', href: '#/categories', text: 'Cancel' }),
        h('button', { class: 'btn btn-text', type: 'button', text: c.archived ? 'Unarchive' : 'Archive', onClick: async () => {
          await setCategoryArchived(repo, c.id, !c.archived);
          ctx.navigate('#/categories');
        } })));
    form.onsubmit = busy(save, async (e) => {
      e.preventDefault();
      try {
        await saveCategory(repo, { ...c, name: name.value, parentId: parent.value || null, spendingType: c.kind === 'expense' ? type.value : undefined });
        ctx.navigate('#/categories');
      } catch (ex) {
        if (ex instanceof LedgerError) toast(ex.message, { type: 'error' }); else throw ex;
      }
    });
    setTimeout(() => name.focus());
    return h('li', {}, form);
  };

  const addRow = (kind, roots, spendingType) => {
    const name = h('input', { class: 'input', placeholder: kind === 'income' ? 'New income category' : 'New expense category', maxlength: 40, 'aria-label': `New ${kind} category` });
    const parent = select([['', 'No parent'], ...roots.map((r) => [r.id, r.name])], '', { 'aria-label': 'Parent category' });
    const add = h('button', { class: 'btn btn-secondary btn-sm', type: 'submit' }, icon('plus'), 'Add');
    const form = h('form', { class: 'add-row', novalidate: true }, name, parent, add);
    form.onsubmit = busy(add, async (e) => {
      e.preventDefault();
      if (!name.value.trim()) return name.focus();
      await saveCategory(repo, { name: name.value, kind, parentId: parent.value || null, spendingType });
      toast(`Added ${name.value.trim()}`);
      ctx.rerender();
    });
    return form;
  };

  mount(main, h('div', { class: 'stack' },
    h('p', { class: 'muted small', text: 'Archived categories stay on old transactions but disappear from pickers.' }),
    ...Object.entries(SPENDING_TYPES).map(([t, label]) => section('expense', label, t)),
    section('income', 'Income')));
}

export function renderFx(main, ctx) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const foreign = [...lk.currencies.values()].filter((c) => c.code !== 'MYR');
  const rates = repo.all('fxRates').sort((a, b) => b.date.localeCompare(a.date) || a.currency.localeCompare(b.currency));

  const currency = select(foreign.map((c) => [c.code, `${c.code} · ${c.name}`]), 'USD', { 'aria-label': 'Currency' });
  const date = h('input', { class: 'input', type: 'date', value: todayISO(), 'aria-label': 'Effective date' });
  const rate = h('input', { class: 'input', inputmode: 'decimal', placeholder: '4.4650', autocomplete: 'off' });
  const source = h('input', { class: 'input', placeholder: 'e.g. Maybank board, Wise', maxlength: 60 });
  const rateField = field({ label: 'MYR per 1 unit', input: rate, hint: 'Example: 1 USD = 4.4650 MYR.' });
  const add = h('button', { class: 'btn btn-primary', type: 'submit' }, icon('plus'), 'Add rate');
  const form = h('form', { class: 'card stack-sm', novalidate: true },
    h('div', { class: 'grid-2' }, field({ label: 'Currency', input: currency }).el, field({ label: 'Effective from', input: date }).el),
    h('div', { class: 'grid-2' }, rateField.el, field({ label: 'Source', input: source }).el),
    h('div', {}, add));
  form.onsubmit = busy(add, async (e) => {
    e.preventDefault();
    try {
      await addFxRate(repo, { currency: currency.value, date: date.value, rateToBase: rate.value, source: source.value });
      toast(`Saved ${currency.value} rate`);
      ctx.rerender();
    } catch (ex) {
      rateField.hint.textContent = ex.message;
      rateField.hint.className = 'field-hint error';
    }
  });

  mount(main, h('div', { class: 'stack' },
    h('p', { class: 'muted small', text: 'Each foreign transaction keeps the rate from its own date. Balances use the latest rate. FinTrack never fetches rates online.' }),
    form,
    rates.length
      ? h('ul', { class: 'list' }, rates.map((r) => h('li', {},
        h('div', { class: 'list-item' },
          h('div', { class: 'grow' },
            h('div', { class: 'tx-title amount', text: `1 ${r.currency} = ${r.rateToBase} MYR` }),
            h('div', { class: 'tx-sub', text: [formatDate(r.date), r.source].filter(Boolean).join(' · ') })),
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': `Delete ${r.currency} rate from ${r.date}`, onClick: async () => { await repo.remove('fxRates', r.id); ctx.rerender(); } }, icon('trash'))))))
      : emptyState({ ic: 'globe', title: 'No rates yet', body: 'Only needed if you hold money in USD, SGD or crypto.' })));
}

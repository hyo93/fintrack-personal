// Budget vs actual (UI_SPECIFICATION §3.6). Budgets are edited inline.
import { h, mount, icon } from '../../components/dom.js';
import { toast } from '../../components/feedback.js';
import { parseAmount, toInputString } from '../../core/money.js';
import { todayISO, monthOf, addMonths } from '../../core/dates.js';
import { monthlySummary, averageByCategory } from '../../core/summary.js';
import { budgetVsActual } from '../../core/budget.js';
import { lookups, setBudget, replaceBudgets } from '../finance.js';
import { money, monthNav, progress, emptyState } from '../ui.js';

export function renderBudget(main, ctx) {
  const repo = ctx.repo;
  const month = ctx.params.query.get('month') || monthOf(todayISO());
  const lk = lookups(repo);
  const txs = repo.all('transactions');
  const summary = monthlySummary(txs, lk.categories, month);
  const budgets = repo.all('budgets').filter((b) => b.month === month);
  const result = budgetVsActual(budgets, summary, lk.categories);
  const byCat = new Map(result.rows.map((r) => [r.categoryId, r]));
  const fmt = (v) => money(v, 'MYR', lk.currencies);

  const expenseCats = [...lk.categories.values()]
    .filter((c) => c.kind === 'expense' && c.operating && !c.archived && !c.deleted);
  // What you budget or spend on comes first, biggest spend on top; the rest folds away.
  const spent = (c) => summary.byCategory.get(c.id) || 0;
  const active = expenseCats.filter((c) => byCat.has(c.id) || spent(c) !== 0)
    .sort((a, b) => spent(b) - spent(a) || a.name.localeCompare(b.name));
  const rest = expenseCats.filter((c) => !active.includes(c)).sort((a, b) => a.name.localeCompare(b.name));

  const row = (c) => {
    const r = byCat.get(c.id);
    const actual = summary.byCategory.get(c.id) || 0;
    const input = h('input', {
      class: 'input budget-input', inputmode: 'decimal', placeholder: '—', 'aria-label': `Budget for ${c.name}`,
      value: r ? toInputString(r.budget) : ''
    });
    input.addEventListener('change', async () => {
      try {
        const text = input.value.trim();
        const value = text ? parseAmount(text) : 0;
        // Unreadable input must not silently clear an existing budget.
        if (value == null) throw new Error(`“${text}” isn’t an amount. Use numbers like 500 or 1,250.50.`);
        await setBudget(repo, month, c.id, value);
        ctx.rerender();
      } catch (e) {
        input.value = r ? toInputString(r.budget) : '';
        toast(e.message, { type: 'error' });
      }
    });
    return h('li', { class: 'budget-row' },
      h('div', { class: 'budget-main' },
        h('span', { class: 'tx-title', text: c.name }),
        input),
      r ? progress(r.pct, r.status) : null,
      h('div', { class: 'budget-meta tx-sub' },
        h('span', { class: 'amount', text: `Spent ${fmt(actual)}` }),
        r && h('span', { class: `amount ${r.remaining < 0 ? 'tone-negative' : ''}`, text: r.remaining < 0 ? `${fmt(-r.remaining)} over` : `${fmt(r.remaining)} left` })));
  };

  const copyLast = async () => {
    const prev = repo.all('budgets').filter((b) => b.month === addMonths(month, -1));
    if (!prev.length) return toast('Last month has no budgets to copy.');
    await replaceBudgets(repo, month, new Map(prev.map((b) => [b.categoryId, b.amountMinor])));
    toast('Copied last month’s budgets');
    ctx.rerender();
  };
  const fromAverage = async () => {
    const avg = averageByCategory(txs, lk.categories, month, 6);
    const rounded = new Map([...avg].filter(([id, v]) => v > 0 && lk.categories.get(id)?.kind === 'expense').map(([id, v]) => [id, Math.ceil(v / 1000) * 1000]));
    if (!rounded.size) return toast('No spending in the last 6 months yet.');
    await replaceBudgets(repo, month, rounded);
    toast('Budgets set from your 6-month average, rounded up to RM 10');
    ctx.rerender();
  };

  const go = (m) => ctx.navigate(`#/budget?month=${m}`);
  const totalPct = result.totals.budget ? result.totals.budgetedActual / result.totals.budget : null;

  mount(main, h('div', { class: 'stack' },
    monthNav(month, go),
    budgets.length
      ? h('section', { class: 'card stack-sm' },
        h('div', { class: 'row-between' },
          h('span', { class: 'muted', text: 'Budgeted categories' }),
          h('span', { class: 'amount' }, h('strong', { text: fmt(result.totals.budgetedActual) }), h('span', { class: 'muted', text: ` of ${fmt(result.totals.budget)}` }))),
        progress(totalPct, totalPct >= 1 ? 'over' : totalPct >= 0.9 ? 'near' : 'ok'),
        result.totals.unbudgetedActual > 0 && h('p', { class: 'tx-sub', text: `Plus ${fmt(result.totals.unbudgetedActual)} in categories without a budget` }))
      : h('section', { class: 'card stack-sm' },
        h('p', { text: 'No budget for this month yet. Type amounts next to the categories you want to limit, or start from a shortcut:' })),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onClick: copyLast }, 'Copy last month'),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onClick: fromAverage }, 'Use 6-month average')),
    expenseCats.length
      ? h('div', { class: 'stack-sm' },
        active.length > 0 && h('ul', { class: 'list budget-list' }, active.map(row)),
        rest.length > 0 && h('details', { class: 'more', open: !active.length },
          h('summary', { text: active.length ? `Other categories (${rest.length})` : 'Categories' }),
          h('ul', { class: 'list budget-list' }, rest.map(row))))
      : emptyState({ ic: 'chart', title: 'No expense categories', action: h('a', { class: 'btn btn-secondary', href: '#/categories' }, icon('tag'), 'Manage categories') })));
}

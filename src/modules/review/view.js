// Monthly review (owner request G): one page, one verdict — is my position improving or getting worse?
import { h, mount } from '../../components/dom.js';
import { todayISO, monthOf, formatMonth, formatDate } from '../../core/dates.js';
import { lookups, monthlyReview, upcomingLarge, positionFor } from '../finance.js';
import { runwayText } from '../forecast/view.js';
import { money, monthNav, progress } from '../ui.js';

export function renderReview(main, ctx) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  const today = todayISO();
  const month = ctx.params.query.get('month') || monthOf(today);
  const fmt = (v) => money(v, 'MYR', lk.currencies);
  const signed = (v) => money(v, 'MYR', lk.currencies, { sign: 'always' });
  const r = monthlyReview(repo, month, today);
  const current = month === monthOf(today);
  const p = current ? positionFor(repo, today) : null;
  const upcoming = current ? upcomingLarge(repo, today) : [];

  const verdict = {
    better: ['Getting better', `Cash ${r.cashChange ? `up ${fmt(r.cashChange)}` : 'held steady'} and net worth up ${fmt(r.netWorthChange)}.`],
    worse: ['Went down this month', r.contractIncome ? `Cash fell ${fmt(-r.cashChange)} and net worth ${fmt(-r.netWorthChange)}. Worth a look at spending.` : `Cash fell ${fmt(-r.cashChange)}: expected in a month with no contract pay. This is what your reserve is for.`],
    steady: ['Holding steady', !r.cashChange && !r.netWorthChange ? 'No change in cash or net worth.' : r.cashChange < 0
      ? `Cash down ${fmt(-r.cashChange)}, but net worth up ${fmt(r.netWorthChange)}: money moved into loans, savings or investments.`
      : `Cash up ${fmt(r.cashChange)}; net worth down ${fmt(-r.netWorthChange)}, mostly from asset values.`]
  }[r.trend];
  const level = r.trend === 'better' ? 'safe' : r.trend === 'worse' && r.contractIncome ? 'attention' : 'safe';

  const row = (label, value, cls = '') => h('div', {}, h('dt', { text: label }), h('dd', { class: `amount ${cls}`, text: value }));
  mount(main, h('div', { class: 'stack' },
    monthNav(month, (m) => ctx.navigate(`#/review?month=${m}`)),
    h('div', { class: `sim-verdict sv-${level}` }, h('strong', { text: verdict[0] }), h('p', { text: verdict[1] })),
    h('dl', { class: 'summary-bar summary-4' },
      row('Income received', fmt(r.income), r.income ? 'tone-positive' : ''),
      row('Spent', fmt(r.expenses)),
      row('Available cash', signed(r.cashChange)),
      row('Net worth', signed(r.netWorthChange))),
    h('section', { class: 'card stack-sm' },
      h('dl', { class: 'kv' },
        h('dt', { text: 'Cash at month end' }), h('dd', { class: 'amount', text: fmt(r.cashEnd) }),
        h('dt', { text: 'Debt paid down' }), h('dd', { class: 'amount', text: r.debtReduced >= 0 ? fmt(r.debtReduced) : `+${fmt(-r.debtReduced)} more owed` }),
        h('dt', { text: 'Investments & EPF' }), h('dd', { class: 'amount', text: signed(r.investChange) }),
        p && h('dt', { text: 'Runway with no contract' }), p && h('dd', { text: `${runwayText(p.runway)} · survival ${runwayText(p.survivalRunway)}` })),
      r.baby && h('div', { class: 'stack-sm' },
        h('div', { class: 'row-between' }, h('strong', { text: r.baby.goal.name }), h('span', { class: 'tx-sub', text: `${Math.round(r.baby.pct * 100)}% · ${fmt(r.baby.funded)} of ${fmt(r.baby.target)}` })),
        progress(r.baby.pct, r.baby.onTrack === false ? 'near' : 'ok'),
        r.babyAdded > 0 && h('p', { class: 'tx-sub', text: `${fmt(r.babyAdded)} set aside this month` }))),
    current && h('section', {},
      h('div', { class: 'group-head' }, h('h2', { text: 'Big costs in the next 60 days' })),
      upcoming.length
        ? h('ul', { class: 'list' }, upcoming.map((l) => h('li', {}, h('div', { class: 'list-item' },
          h('div', { class: 'grow' }, h('div', { class: 'tx-title', text: l.label }), h('div', { class: 'tx-sub', text: formatDate(l.date) })),
          h('span', { class: 'amount', text: fmt(-l.amount) })))))
        : h('p', { class: 'muted small', text: 'Nothing over RM 1,000 coming up besides your usual loans and bills.' })),
    h('p', { class: 'small muted', text: `${formatMonth(month)}, cash basis: money that actually came in and went out. Net worth includes property and investment values you’ve entered.` })));
}

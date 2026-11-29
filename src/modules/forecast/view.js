// 12-month cashflow forecast and runway (UI_SPECIFICATION §3.10).
import { h, mount, icon, field } from '../../components/dom.js';
import { toast } from '../../components/feedback.js';
import { formatMonth, formatDate, addMonths, monthOf } from '../../core/dates.js';
import { SCENARIOS, projectCashflow } from '../../core/forecast.js';
import { lineChart } from '../../components/chart.js';
import { lookups, forecastInputs, runwayFor, saveForecastAssumptions, positionFor, saveReserveSettings } from '../finance.js';
import { money, segmented, emptyState } from '../ui.js';

const KINDS = [['contract', 'Contracts'], ['income', 'Other income'], ['fixed', 'Bills & fixed'], ['loan', 'Loans'], ['card', 'Cards'], ['variable', 'Day-to-day']];
const COLORS = { base: 'var(--series-1)', conservative: 'var(--series-2)', optimistic: 'var(--series-3)' };

export function runwayText(r) {
  if (r.beyondHorizon) return `${r.horizonMonths}+ months`;
  if (r.obligations == null) return '—';
  return `${r.obligations.toFixed(1)} months`;
}

export function renderForecast(main, ctx) {
  const repo = ctx.repo;
  const lk = lookups(repo);
  if (!lk.accounts.size) {
    return mount(main, emptyState({ ic: 'forecast', title: 'Forecast needs your accounts', body: 'Add your accounts, bills and contracts, and FinTrack projects your cash for the next 12 months.', action: h('a', { class: 'btn btn-primary', href: '#/accounts/new' }, icon('plus'), 'Add account') }));
  }
  const scenario = ctx.params.query.get('s') || 'base';
  const input = forecastInputs(repo);
  const runs = Object.fromEntries(Object.keys(SCENARIOS).map((s) => [s, projectCashflow({ ...input, scenario: s })]));
  const run = runs[scenario];
  const r = runwayFor(repo, input.today, input);
  const missingFx = input.contracts.filter((x) => x.missingFx).map((x) => x.contract);
  const fmt = (v) => money(v, 'MYR', lk.currencies);
  const target = r.input.essentialMonthly * 6;
  const shortfalls = run.months.filter((m) => m.closing < 0);
  const lowest = run.months.reduce((a, m) => (m.closing < a.closing ? m : a), run.months[0]);

  const chart = lineChart({
    labels: run.months.map((m) => formatMonth(m.month, 'short').split(' ')[0]),
    tooltipLabels: run.months.map((m) => `End of ${formatMonth(m.month)}`),
    series: Object.keys(SCENARIOS).map((s) => ({
      name: SCENARIOS[s], color: COLORS[s], values: runs[s].months.map((m) => m.closing / 100), emphasis: s === scenario ? true : false
    })),
    reference: target > 0 ? { value: target / 100, label: '6-mo fund' } : null,
    format: (v) => fmt(Math.round(v * 100)),
    ariaLabel: `Projected cash at the end of each month for the next 12 months. Lowest ${fmt(lowest.closing)} in ${formatMonth(lowest.month)}.`
  });

  // Month table: each cell expands to its source lines (AR-11.5).
  const table = h('div', { class: 'forecast-table' }, run.months.map((m) => {
    const kinds = KINDS.filter(([k]) => m.byKind[k]);
    return h('details', { class: `fc-month ${m.closing < 0 ? 'is-short' : ''}` },
      h('summary', {},
        h('span', { class: 'fc-name', text: formatMonth(m.month) }),
        h('span', { class: 'amount fc-in tone-positive', text: m.inflow ? `+${fmt(m.inflow).replace(/^RM /, '')}` : '' }),
        h('span', { class: 'amount fc-out', text: m.outflow ? `−${fmt(m.outflow).replace(/^RM /, '')}` : '' }),
        h('span', { class: `amount fc-close ${m.closing < 0 ? 'tone-negative' : ''}`, text: fmt(m.closing) })),
      h('div', { class: 'fc-detail' },
        h('dl', { class: 'kv' },
          h('dt', { text: 'Start of month' }), h('dd', { text: fmt(m.opening) }),
          ...kinds.flatMap(([k, label]) => [h('dt', { text: label }), h('dd', { class: m.byKind[k] > 0 ? 'tone-positive' : '', text: money(m.byKind[k], 'MYR', lk.currencies, { sign: 'always' }) })]),
          h('dt', { text: 'End of month' }), h('dd', {}, h('strong', { text: fmt(m.closing) }))),
        m.lines.length > 0 && h('ul', { class: 'fc-lines' }, m.lines.map((l) => h('li', {},
          h('span', { text: `${l.label}${l.date ? ` · ${formatDate(l.date, { day: 'numeric', month: 'short' })}` : ''}${l.overdue ? ' · overdue' : ''}${l.status ? ` · ${l.status}` : ''}` }),
          h('span', { class: `amount ${l.amount > 0 ? 'tone-positive' : ''}`, text: money(l.amount, 'MYR', lk.currencies, { sign: 'always' }) }))))));
  }));

  mount(main, h('div', { class: 'stack' },
    h('section', { class: 'card runway' },
      h('p', { class: 'muted small', text: 'If no new contract comes' }),
      h('p', { class: 'amount-xl', text: runwayText(r) }),
      h('p', { class: 'small muted', text: r.beyondHorizon
        ? 'Your cash covers every bill, loan and day-to-day cost for at least 5 years without new contract income.'
        : `Cash today ${fmt(r.input.openingCash)} covers all bills, loans and day-to-day spending until about ${formatMonth(addMonths(monthOf(input.today), Math.floor(r.obligations + (1 - r.firstMonthFraction))))}.` }),
      r.simple != null && h('p', { class: 'small muted', text: `Essentials only (${fmt(r.input.essentialMonthly)}/month${r.input.essentialSource === 'budget' ? ', from your budget' : ''}): ${r.simple.toFixed(1)} months.` }),
      r.input.essentialSource === 'none' && h('p', { class: 'small tone-warning', text: 'Mark essential categories and record a month of spending (or set a budget) for a sharper estimate.' })),
    noIncomeSection(ctx, lk, fmt),
    segmented(Object.entries(SCENARIOS), scenario, (s) => ctx.navigate(`#/forecast?s=${s}`), 'Scenario'),
    h('p', { class: 'small muted', text: {
      base: 'Base: confirmed and earned contracts on their expected dates. Expected contracts are left out.',
      conservative: `Conservative: contracts paid ${input.assumptions.conservativePayDelayMonths ?? 1} month late, day-to-day spending +${input.assumptions.conservativeVariableUpliftPct ?? 10}%. Expected contracts left out.`,
      optimistic: `Optimistic: also counts expected contracts${input.assumptions.optimisticUseProbability !== false ? ', weighted by how likely they are' : ''}.`
    }[scenario] }),
    missingFx.length > 0 && h('div', { class: 'alert alert-warning' }, icon('alert'),
      h('p', { class: 'grow', text: `Left out (no exchange rate): ${missingFx.map((c) => `${c.title} (${c.currency})`).join(', ')}.` }),
      h('a', { class: 'btn btn-text', href: '#/fx', text: 'Add rate' })),
    shortfalls.length > 0 && h('div', { class: 'alert alert-danger', role: 'alert' }, icon('alert'),
      h('p', { class: 'grow', text: `Cash runs short in ${formatMonth(shortfalls[0].month)} (${fmt(shortfalls[0].closing)}) in the ${SCENARIOS[scenario].toLowerCase()} case.` })),
    chart,
    h('div', { class: 'fc-head' }, h('span', { text: 'Month' }), h('span', { text: 'In' }), h('span', { text: 'Out' }), h('span', { text: 'Cash at end' })),
    table,
    input.variableSource !== 'history' && h('p', { class: 'small muted', text: input.variableSource === 'budget'
      ? 'Day-to-day spending uses this month’s budget until you have a full month of history.'
      : 'Day-to-day spending is zero until you record a month of spending or set a budget.' }),
    assumptionsPanel(ctx, input.assumptions)));
}

// "What happens if I have no income for 3, 6 or 12 months?" and the sign-off reserve (D2).
function noIncomeSection(ctx, lk, fmt) {
  const p = positionFor(ctx.repo);
  const rs = p.reserve;
  const minIn = h('input', { class: 'input', type: 'number', min: 1, max: 24, value: rs.minMonths, 'aria-label': 'Minimum months' });
  const tgtIn = h('input', { class: 'input', type: 'number', min: 1, max: 24, value: rs.targetMonths, 'aria-label': 'Comfortable months' });
  const save = async () => { await saveReserveSettings(ctx.repo, { minMonths: minIn.value, targetMonths: tgtIn.value }); toast('Reserve updated'); ctx.rerender(); };
  minIn.addEventListener('change', save);
  tgtIn.addEventListener('change', save);
  return h('section', { class: 'card stack-sm' },
    h('h2', { text: 'With no contract income' }),
    h('dl', { class: 'summary-bar' }, p.noIncomeTable.map((r) => h('div', {},
      h('dt', { text: `After ${r.months} months` }),
      h('dd', { class: `amount ${r.cash < 0 ? 'tone-negative' : ''}`, text: r.cash == null ? '—' : fmt(r.cash) }),
      h('dd', { class: 'tx-sub', text: r.endMonth ? `end of ${formatMonth(r.endMonth, 'short')}` : '' })))),
    h('p', { class: 'small muted', text: `Starting from ${fmt(p.cash.total)} cash and spending as you do now (about ${fmt(p.spendPerMonth)} a month, incl. planned costs). Unavoidable part: loans ${fmt(p.burn.loans)} + bills ${fmt(p.burn.bills)} + essential day-to-day ${fmt(p.burn.essentialVariable)} = ${fmt(p.burn.total)}.` }),
    h('details', { class: 'more' }, h('summary', { text: `Sign-off reserve: ${rs.minMonths}–${rs.targetMonths} months of spending (${fmt(rs.minimum)}–${fmt(rs.target)})` }),
      h('div', { class: 'grid-2' }, field({ label: 'Minimum months before signing off', input: minIn }).el, field({ label: 'Comfortable months', input: tgtIn }).el),
      h('p', { class: 'field-hint', text: 'The emergency fund goal uses the comfortable number. Baby costs still to save are added on top.' })));
}

function assumptionsPanel(ctx, a) {
  const delay = h('input', { class: 'input', type: 'number', min: 0, max: 6, value: a.conservativePayDelayMonths ?? 1 });
  const uplift = h('input', { class: 'input', type: 'number', min: 0, max: 100, value: a.conservativeVariableUpliftPct ?? 10 });
  const haircut = h('input', { class: 'input', type: 'number', min: 0, max: 50, value: a.conservativeFxHaircutPct ?? 0 });
  const prob = h('input', { type: 'checkbox', checked: a.optimisticUseProbability !== false });
  const save = async () => {
    await saveForecastAssumptions(ctx.repo, {
      conservativePayDelayMonths: Math.max(0, Number(delay.value) || 0),
      conservativeVariableUpliftPct: Math.max(0, Number(uplift.value) || 0),
      conservativeFxHaircutPct: Math.max(0, Number(haircut.value) || 0),
      optimisticUseProbability: prob.checked
    });
    toast('Assumptions updated');
    ctx.rerender();
  };
  for (const el of [delay, uplift, haircut, prob]) el.addEventListener('change', save);
  return h('details', { class: 'more card' }, h('summary', { text: 'Assumptions' }),
    h('div', { class: 'stack-sm' },
      h('div', { class: 'grid-2' },
        field({ label: 'Conservative: payment delay (months)', input: delay }).el,
        field({ label: 'Conservative: extra day-to-day spending (%)', input: uplift }).el),
      field({ label: 'Conservative: FX haircut on foreign contracts (%)', input: haircut }).el,
      h('label', { class: 'check' }, prob, h('span', { text: 'Optimistic: weight expected contracts by likelihood' })),
      h('p', { class: 'field-hint', text: 'Essential categories (for the runway) are set under Settings → Categories.' })));
}

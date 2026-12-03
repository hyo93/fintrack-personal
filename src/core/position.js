// Personal financial position for an offshore contract worker (PERSONALIZATION.md §2). Pure.

// Liquidity tiers: 1 = spendable now (counts in runway), 2 = can be sold/withdrawn (not in runway), 3 = locked.
const TIER = {
  cash: 1, bank: 1, ewallet: 1,
  fixed_deposit: 2, brokerage: 2, crypto_wallet: 2, epf_flexible: 2,
  epf: 3, property: 3, other_asset: 3
};
export const liquidityTier = (account) => (account.class === 'asset' && account.type !== 'receivable' ? TIER[account.type] ?? 3 : null);
export const TIER_LABELS = { 1: 'Cash you can spend', 2: 'Can be sold or withdrawn', 3: 'Locked (EPF, property)' };

// Monthly burn: what leaves every month with zero income (loan instalments + fixed bills + essential day-to-day).
export function monthlyBurn({ commitments, essentialVariable }) {
  const total = (kind) => commitments.groups.find((g) => g.kind === kind)?.total || 0;
  const loans = total('loan');
  const bills = total('bill');
  return { loans, bills, essentialVariable: essentialVariable || 0, total: loans + bills + (essentialVariable || 0) };
}

// Cash a no-income projection spends over the next n months from today (this month counts only for the days left).
export function spentOver(projection, n) {
  const ms = projection.months;
  const frac = projection.firstMonthFraction ?? 1;
  const i = Math.max(1, Math.min(n, ms.length - 1));
  const through = ms[0].opening - ms[i - 1].closing; // this month's remainder + (n-1) full months
  const next = ms[i].outflow - ms[i].inflow;
  return Math.max(0, Math.round(through + (1 - frac) * Math.max(0, next)));
}

// Emergency reserve (owner rules, 2026-11-30): at least 3 months of survival (essential) spending, 6 preferred.
// It's kept separate from the baby fund: money set aside for other goals doesn't count as emergency cash.
// needMin/needTarget: what the survival projection spends over those months (bills, loans, essentials).
// emergencyCash, when given, is what's set aside in the emergency fund (used once income is split by plan).
export function signOffReserve({ cash, earmarked = 0, needMin, needTarget, minMonths = 3, targetMonths = 6, emergencyCash: set }) {
  const emergencyCash = set ?? Math.max(0, cash - earmarked);
  const minimum = needMin;
  const target = needTarget;
  const status = emergencyCash < minimum ? 'short' : emergencyCash < target ? 'minimum' : 'comfortable';
  return {
    minimum, target, cash, earmarked, emergencyCash, status, minMonths, targetMonths,
    shortBy: Math.max(0, minimum - emergencyCash), toTarget: Math.max(0, target - emergencyCash), aboveTarget: Math.max(0, emergencyCash - target)
  };
}

// Sign-off simulator: n months with no work, spending normally vs on the survival budget.
// Only money already received counts; no new contract is assumed (both projections exclude contracts).
// status: safe | attention (left with less than minMonths of survival spending) | action (cash runs out).
export function signOffScenario({ normal, survival, months: n, minMonths = 3 }) {
  const at = (p, k) => p.months[Math.min(k, p.months.length - 1)];
  const normalCash = at(normal, n).closing;
  const survivalCash = at(survival, n).closing;
  // What survival spending still needs in the months after the break: the cushion to hold when it ends.
  const cushion = Math.max(0, at(survival, n).closing - at(survival, n + minMonths).closing);
  const runsOut = (p) => p.months.slice(0, n + 1).find((m) => m.closing < 0)?.month || null;
  let status = 'safe';
  let advice = null;
  if (normalCash < 0) { status = 'action'; advice = survivalCash >= 0 ? 'cut' : 'contract'; }
  else if (normalCash < cushion) { status = 'attention'; advice = survivalCash >= cushion ? 'cut' : 'contract'; }
  return { months: n, endMonth: at(normal, n).month, normalCash, survivalCash, cushion, status, advice, runsOutNormal: runsOut(normal), runsOutSurvival: runsOut(survival) };
}

// Cash left after 3 / 6 / 12 months with no contract income, from a no-income projection that starts this month.
export function noIncomeTable(projection, horizons = [3, 6, 12]) {
  return horizons.map((n) => {
    const m = projection.months[Math.min(n, projection.months.length - 1)];
    return { months: n, endMonth: m?.month, cash: m?.closing ?? null };
  });
}

// Onboard / on leave / next contract, from contract work dates.
export function workStatus(contracts, today) {
  const live = contracts.filter((c) => !c.deleted && c.status !== 'cancelled');
  const onboard = live.find((c) => c.startDate && c.endDate && c.startDate <= today && today <= c.endDate) || null;
  const finished = live.filter((c) => c.endDate && c.endDate < today).sort((a, b) => b.endDate.localeCompare(a.endDate))[0] || null;
  const next = live.filter((c) => c.startDate && c.startDate > today && ['expected', 'confirmed'].includes(c.status))
    .sort((a, b) => a.startDate.localeCompare(b.startDate))[0] || null;
  return { onboard, leaveSince: onboard ? null : finished?.endDate || null, next };
}

// Trailing-12-month figures: irregular income makes single months meaningless.
export function trailing12({ monthsData }) {
  const income = monthsData.reduce((s, m) => s + m.income, 0);
  const expenses = monthsData.reduce((s, m) => s + m.expenses, 0);
  const withData = monthsData.filter((m) => m.income || m.expenses).length;
  return {
    income, expenses,
    // Divide by the months actually recorded (gap months with spending count), so a new user isn't averaged over empty months.
    avgMonthlyIncome: Math.round(income / Math.max(1, withData)),
    savingsRate: income > 0 ? (income - expenses) / income : null,
    monthsWithData: withData
  };
}

export function debtRatios({ totalOwed, totalAssets, monthlyInstalments, avgMonthlyIncome }) {
  return {
    debtToAsset: totalAssets > 0 ? totalOwed / totalAssets : null,
    debtService: avgMonthlyIncome > 0 ? monthlyInstalments / avgMonthlyIncome : null
  };
}

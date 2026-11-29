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

// D2: 3 months of burn is the minimum to hold before signing off, 6 is comfortable. Baby costs still to save sit on top.
// needMin/needTarget, when given, are what the no-income projection actually spends over those months
// (same basis as the runway, incl. planned costs), so the reserve and the runway never contradict each other.
export function signOffReserve({ burn, cash, minMonths = 3, targetMonths = 6, babyToSave = 0, needMin, needTarget }) {
  const minimum = (needMin ?? burn * minMonths) + babyToSave;
  const target = (needTarget ?? burn * targetMonths) + babyToSave;
  const status = cash < minimum ? 'short' : cash < target ? 'minimum' : 'comfortable';
  return { minimum, target, cash, status, shortBy: Math.max(0, minimum - cash), toTarget: Math.max(0, target - cash), aboveTarget: Math.max(0, cash - target), babyToSave, minMonths, targetMonths };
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

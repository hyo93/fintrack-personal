// Budget vs actual for one month (UI_SPECIFICATION §3.6). Base minor units.

export function budgetVsActual(budgets, summary, categories) {
  const rows = [];
  const budgeted = new Set();
  for (const b of budgets) {
    if (b.deleted) continue;
    budgeted.add(b.categoryId);
    const actual = summary.byCategory.get(b.categoryId) || 0;
    const pct = b.amountMinor > 0 ? actual / b.amountMinor : null;
    rows.push({
      categoryId: b.categoryId,
      category: categories.get(b.categoryId),
      budget: b.amountMinor,
      actual,
      remaining: b.amountMinor - actual,
      pct,
      status: pct == null ? 'none' : pct >= 1 ? 'over' : pct >= 0.9 ? 'near' : 'ok'
    });
  }
  const unbudgeted = [...summary.byCategory]
    .filter(([id, v]) => !budgeted.has(id) && v !== 0 && categories.get(id)?.kind === 'expense')
    .map(([id, actual]) => ({ categoryId: id, category: categories.get(id), actual }));
  const budgetedActual = rows.reduce((s, r) => s + r.actual, 0);
  const unbudgetedActual = unbudgeted.reduce((s, r) => s + r.actual, 0);
  const totals = {
    budget: rows.reduce((s, r) => s + r.budget, 0),
    budgetedActual, // compare this, not the grand total, against the budget
    unbudgetedActual,
    actual: budgetedActual + unbudgetedActual
  };
  return { rows, unbudgeted, totals };
}

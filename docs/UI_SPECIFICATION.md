# FinTrack Personal — UI Specification

**Status:** Approved (M1, 2026-11-29) · **Version:** 0.1

---

## 1. Principles

1. **Phone first.** Designed at 360–430px, enhanced at ≥ 768px and ≥ 1200px.
2. **Fast entry.** An expense takes ≤ 3 taps + amount: FAB → amount → category → save. Account and date default to the last used / today.
3. **Every number is tappable.** Tapping a figure opens a drill-down listing the records and the formula (AR-1.4).
4. **Truth over polish.** Warnings for stale prices, missing FX, over-allocated goals and overdue receivables are visible, never hidden in a menu.
5. **No surprises.** Destructive actions confirm and name the record. Undo toast for 8 s after delete/void.

## 2. Navigation

| Viewport | Pattern |
|---|---|
| < 768px | Bottom tab bar (5): **Home · Transactions · Forecast · Wealth · More**. Floating "+" button on Home and Transactions. |
| ≥ 768px | Left sidebar with the same items expanded, plus sub-items. "+" lives in the top bar. |

| Route | Screen | Phase |
|---|---|---|
| `#/lock` | Unlock / first-run setup | 02 |
| `#/home` | Dashboard | 07 (basic version in 03) |
| `#/transactions` | Transaction list, month switcher, filters | 03 |
| `#/transactions/new?type=` | Entry form | 03 |
| `#/accounts`, `#/accounts/:id` | Accounts list / account register + reconcile | 03 |
| `#/budget` | Budget vs actual | 03 |
| `#/recurring` | Recurring templates & due items | 03 |
| `#/wealth` | Net worth, assets, liabilities overview | 04 |
| `#/investments`, `#/investments/:instrumentId` | Portfolio, holding detail | 04 |
| `#/loans/:id` | Loan detail, amortisation, payments | 04 |
| `#/contracts` | Offshore contract board | 05 |
| `#/forecast` | 12-month cashflow, scenarios, runway | 05 |
| `#/goals`, `#/goals/:id` | Goals & allocations | 06 |
| `#/reports/:report` | Reports | 07 |
| `#/settings` | Settings, categories, currencies & FX, security, backup | 02+ |

"More" opens: Accounts, Budget, Recurring, Contracts, Goals, Reports, Settings.

## 3. Screens

### 3.1 Lock / setup (Phase 02)

- **First run:** welcome → create passphrase (strength meter, min 12 chars or 4 words) → show 32-char **recovery key** with "I have written this down" checkbox + re-type the last 4 chars → base currency (MYR) → seed default categories (opt-out) → create first accounts (wizard: name, type, opening balance).
- **Unlock:** passphrase field, "Use recovery key" link. 5 wrong attempts → 30 s delay, increasing.
- **Restore from backup** is available on the first-run screen.
- *Phase 02 note:* the base-currency step and the first-accounts wizard move to Phase 03 (accounts don't exist yet). MYR is the seeded default.

### 3.2 Home / Dashboard (Phase 07; minimal in 03)

Order on mobile (single column):

1. **Alert strip** (only when relevant): overdue receivable, forecast shortfall, backup overdue, stale prices, over-allocated goal.
2. **Runway card** (hero): "If no new contract: **8.4 months**". Sub-line: Available cash RM X · essential spend RM Y/mo. Tap → forecast.
3. **KPI grid (2×3):** Net worth · Available cash · Receivables (owed to you) · This month income · This month expenses · Savings rate.
4. **Upcoming 30 days:** next contract payments (with status badge), bills, loan instalments.
5. **Goals strip:** Emergency fund & Baby fund progress bars + "Free to allocate RM X".
6. **Cashflow mini-chart:** 12-month base-case closing cash line with conservative band.
7. **Recent transactions** (5).

Desktop: 12-column grid. Runway + KPIs on top row, chart + upcoming in the second, goals + recent in the third.

### 3.3 Transaction entry (Phase 03)

A segmented control at the top picks the type: **Expense · Income · Transfer · More ▾** (Card payment, Loan payment, Adjustment).

| Field | Behaviour |
|---|---|
| Amount | Large numeric keypad input, typed in sen-safe form (`12.5` → 12.50). Currency chip shows the account currency. |
| Category | Grid of recent / top 8 + search. Hidden for Transfer. |
| Account (From/To) | Defaults to last used. Transfer shows From → To with a swap button. Cross-currency shows a second amount field + FX rate (auto-computed, editable). |
| Date | Today default; quick chips Yesterday / pick. |
| Description | Autocomplete from past descriptions; picking one suggests its last category. |
| Split | "Split" link → multiple category rows; remaining amount shown live; save disabled until remainder = 0. |
| Notes | Collapsible. |
| Repeat | "Make recurring" → schedule picker → creates template. |

On save: duplicate check (AR-9.2) → inline warning "Similar transaction on 27 Nov — save anyway?" → toast with Undo.

**Loan payment form:** pick loan → instalment pre-filled → principal/interest split pre-filled (AR-4.3), editable, with a live check that they sum to the total.

### 3.4 Transactions list

- Month header with ← → and a month picker; summary bar: Income · Expenses · Net.
- Grouped by day; each row: category icon, description, account, amount (expense neutral colour, income green, transfer grey with ⇄ icon).
- Filters: account, category, type, text search, amount range. Filters persist in the URL.
- Swipe-left (mobile) / row menu: Edit, Duplicate, Void, Delete.

### 3.5 Accounts & reconcile

- Grouped: Cash & bank · E-wallets · Investments · Retirement (EPF) · Property · Credit cards · Loans. Each group shows a subtotal in MYR, with the original currency beneath.
- Account register: running balance column.
- **Reconcile**: enter the statement balance and date → app shows the difference → user either finds the missing transactions or posts a Balance Adjustment (AR-3.10).

### 3.5a Monthly commitments (added 2026-11-29, owner request)

Top of **Recurring**, plus a line on Home: the total committed each month, grouped as Loan instalments (from loan terms or loan-payment templates), Fixed bills (active expense templates, non-monthly shown as monthly equivalent), Budgets (this month's, excluding categories a bill already covers), Savings plans (goal monthly plans and recurring transfers to non-liquid accounts). Each item links to its source; nothing is counted twice.

### 3.5b Commitments tab & visual Home (v1.2, owner request)

- Primary navigation: Home · Transactions · Forecast · **Commitments** · More (Wealth moved to More).
- Commitments: total, group split bar, paid-this-month progress; per group, inline edits (loan instalment, bill amount, budget, goal monthly plan), add links, stop bill, pay links for unpaid items.
- Home is a tile dashboard; every visual also shows its key numbers in text.

### 3.6 Budget

Table/cards per category: Budget · Actual · Remaining · bar. Over-budget turns amber at 90% and red at 100%+. "Copy last month" and "Set from 6-month average" actions. Unbudgeted spending is listed at the bottom.

### 3.7 Wealth (net worth)

- Headline net worth + "incl. receivables" secondary.
- Stacked bar: assets by class vs liabilities.
- Lists: assets by class (value, % of total, last valuation date, stale flag), liabilities (owed, rate, monthly instalment, payoff date).
- "Update valuations" quick screen: one row per valuation-based account and instrument price, with the last value and an input for the new one. Designed for a monthly 2-minute routine.

### 3.8 Investments

- Portfolio table: instrument, qty, avg cost, price (+date), market value (MYR), unrealised P/L (amount, %), weight.
- Toggle: show in original currency.
- Totals: market value, cost, unrealised, realised YTD, dividends YTD.
- Holding detail: trade history, dividend history, P/L split into price vs FX effect (AR-5.13).

### 3.9 Contracts board (Phase 05)

- Kanban columns on desktop / segmented list on mobile: **Expected · Confirmed · Earned (owed) · Received · Cancelled**.
- Card: title, client, work dates, net amount (currency), expected pay date, overdue badge, probability (expected only).
- Status advance via one primary button ("Mark confirmed" / "Mark earned" / "Record payment"). "Record payment" asks for amount, date and account, and supports partial payments.
- Header totals: Pipeline (expected, raw and probability-weighted) · Confirmed · Owed to you · Received this year.
- Explicit copy under Expected: "Not counted in cash or base forecast."

### 3.10 Forecast (Phase 05)

- Scenario toggle: Conservative · **Base** · Optimistic. Default Base.
- Chart: monthly closing cash (bars or line) for the selected scenario, the other two as faint lines, emergency target as a horizontal dashed line, shortfall months red.
- Table: rows = months; columns = Opening · Income · Fixed · Variable · Loans · One-offs · Closing. Tap any cell → list of source lines (AR-11.5).
- Runway panel (AR-11.6).
- "Add planned item" button (one-off future income or expense).
- Assumptions drawer: delay months, variable uplift, FX haircut, essential categories.

### 3.11 Goals (Phase 06)

- Card per goal: name, icon by type, progress bar (covered vs over-allocated hatched), saved / target, target date, required per month vs planned, estimated completion or "Not on track".
- Top banner: **Free to allocate: RM X** (AR-8.5).
- Actions: Allocate (pick account + amount), Release, Allocate + Transfer (AR-8.6), Edit target.
- Emergency fund card shows "Covers N.N months of essential spending".

### 3.12 Reports (Phase 07)

Period selector everywhere: This month · Last month · Last 3/6/12 months · YTD · Custom range.

| Report | Visual |
|---|---|
| Monthly cashflow | Grouped bars income vs expenses per month + net line |
| Expense categories | Horizontal bar ranked (not pie; pie only when ≤ 6 slices) + table |
| Net worth history | Line from snapshots + bridge table (AR-10.3) |
| Asset allocation | Stacked bar / treemap by class |
| Debt breakdown | Bars by loan + payoff timeline |
| Investment performance | Value vs cost line, realised/unrealised/dividends table |
| 12-month forecast | Same as the forecast screen, printable |

Each report has a "Show data" table and "Export CSV" (plaintext, with a warning that it is unencrypted).

### 3.13 Settings

Sections: Profile (base currency, month start day) · Categories (tree editor, essential/fixed flags) · Currencies & FX rates · Security (change passphrase, view recovery key status, auto-lock) · **Backup & restore** (export encrypted, restore, last backup date, reminder interval) · Data (rebuild snapshots, purge deleted, storage usage, persistence status) · About (version, rules version, changelog link).

## 4. Visual design

| Token | Value |
|---|---|
| Font | System UI stack (`-apple-system, Segoe UI, Roboto, …`); tabular numerals (`font-variant-numeric: tabular-nums`) for all amounts |
| Base size | 16px body, 14px secondary, 28–34px hero figures |
| Spacing | 4px scale (4, 8, 12, 16, 24, 32) |
| Radius | 12px cards, 8px inputs |
| Colour | Neutral surfaces; one accent (teal `#0F766E`); semantic: positive `#15803D`, warning `#B45309`, negative `#B91C1C`, info `#1D4ED8`. Light & dark themes via CSS custom properties, following `prefers-color-scheme` with a manual override |
| Contrast | WCAG AA minimum (4.5:1 text, 3:1 UI) in both themes |
| Touch targets | ≥ 44 × 44 px |
| Icons | Inline SVG set (vendored), no icon fonts |
| Motion | ≤ 200ms transitions; respect `prefers-reduced-motion` |

Amount colour rules: expenses are **neutral** text (not red). Red is reserved for shortfalls, losses and overdue items. Income green, transfers grey.

## 5. States

Every list and chart defines: **empty** (explains what to add, with a CTA), **loading** (skeleton, < 300 ms usually so no spinner flash), **error** (what failed + retry), **warning** (data incomplete, e.g. missing FX → amounts excluded, with a count).

## 6. Accessibility

- Semantic HTML (`button`, `label`, `table` for tabular data).
- All charts include an accessible data table (visually hidden or toggle).
- Focus visible; full keyboard operation on desktop; modal focus trap; `Esc` closes.
- Do not rely on colour alone: icons/labels accompany status colours.

## 7. Copy guidelines

- Plain language: "Owed to you", not "Accounts receivable". "Free to allocate", not "Unallocated liquid assets".
- Amounts always carry currency.
- Status names match the contract lifecycle exactly: Expected, Confirmed, Earned, Received, Cancelled.

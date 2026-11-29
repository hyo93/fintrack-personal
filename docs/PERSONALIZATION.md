# FinTrack Personal — Personalisation Proposal (v1.1)

**Status:** Approved 2026-11-29 (D1–D6 below) · **Date:** 2026-11-29 · **Based on:** owner's financial profile (2026-11-29)
**Process:** SDD. Nothing here is built until the decisions in §9 are approved.

> FinTrack shows facts and arithmetic. It does not give personalised investment advice, and nothing here is a recommendation to buy, sell or repay any specific product.

---

## 1. What matters most in this profile

| Fact | Consequence for FinTrack |
|---|---|
| Income comes from offshore contracts with gaps; it is **not** monthly | Monthly "savings rate" and "income this month" are misleading. Use **trailing-12-month averages** and **runway**. |
| Commitments are high and mostly fixed (historically ~RM 11–12k/month, of which ~RM 6.2k is loan instalments) | The key number is **monthly burn** (what leaves every month even with zero income), not the budget. |
| Two properties + EPF ≈ most of net worth | Net worth can look healthy while cash is short. Always show **liquid vs locked** side by side. |
| Baby due ~May 2027 (~6 months away) | A dated **Baby Fund** with a cost plan, and baby costs **added to the forecast from May 2027**. |
| Sign-off decisions ("can I take a longer break?") | A **sign-off reserve** check: cash needed before going on leave vs cash you have. |
| Personal system, not shared with wife | Wife's salon income stays out unless she actually transfers money to the household (see D3). |

## 2. Metrics to monitor (definitions)

| Metric | Definition | Answers |
|---|---|---|
| **Cash available today** | Bank + cash + e-wallet balances (Tier 1). Excludes investments, EPF, property, money owed to you. Card balances shown beside it. | How much do I actually have? |
| **Monthly burn** | Monthly commitments (loan instalments + fixed bills + family support) + average essential variable spending (last 6 months; budget until there's history). | What are my unavoidable monthly costs? |
| **No-income runway** | Months until Tier 1 cash runs out with zero contract income, all commitments paid (exists). | How long can we last? |
| **No-income table** | Cash left after 3 / 6 / 12 months with no income. | What happens if income stops for 3/6/12 months? |
| **Sign-off reserve** | Monthly burn × reserve months (D2) + baby costs still to save before the due date. Shows **surplus or shortfall** against cash available. | How much to keep before signing off? Can I take a longer break? |
| **Cash above reserve** | Cash available − sign-off reserve (never negative on display). | How much is free to invest, prepay debt or spend? |
| **Average monthly income (12 mo)** | Contract income actually received in the last 12 months ÷ 12. | What do I really earn per month? |
| **Savings rate (12 mo)** | (12-month income − 12-month spending) ÷ 12-month income. Replaces the monthly figure. | Am I saving over a full contract cycle? |
| **Debt service ratio** | Monthly loan instalments ÷ average monthly income (12 mo). | How much of my income goes to debt? |
| **Debt-to-asset** | Total owed ÷ total assets. | How leveraged am I? |
| **Net worth split** | Liquid (Tier 1) · Investments (Tier 2) · EPF · Property equity, as shares of net worth. | How much is tied up in property? Is it improving? |
| **Interest paid (YTD)** | Loan Interest category this year (exists in the ledger). | How much interest am I paying? |

## 3. Proposed dashboard (Home), in priority order

1. **Status line**: "On leave since 12 Nov · next contract: FPSO Jan (confirmed, pay ~15 Feb)" or "Onboard until 20 Dec".
2. **Runway card** (hero): "If no new contract: 8.4 months" · cash available · monthly burn.
3. **Sign-off reserve**: "Reserve needed RM 78,000 · you have RM 92,000 · RM 14,000 above reserve" (or "short by …").
4. **Money owed to you & next contract payment** (exists).
5. **Baby**: "May 2027 · 5 months to go · Baby Fund 40% · needs RM 1,430/month".
6. **Monthly commitments** total, with a debt-service-ratio note (exists, extended).
7. **Net worth** with liquid / investments / EPF / property-equity split bar and change since last month.
8. **This month**: spending vs budget, due bills, recent transactions (exists, moved lower).

Removed from Home: monthly savings % (replaced by the 12-month version in Reports).

## 4. Account structure

| Group | Accounts (owner to confirm names/balances) | Liquidity tier |
|---|---|---|
| Cash & bank | Maybank, Hong Leong, RYT, other savings, Cash | **Tier 1** (runway) |
| Credit cards | Each card separately | — (liability) |
| Investments | Moomoo US (USD): SPY, Bitcoin ETF · Moomoo MY / Bursa (MYR): Maybank shares · other platforms | **Tier 2** (sellable, not in runway) |
| Retirement | EPF. Optionally a separate **EPF Akaun Fleksibel** (withdrawable since 2024) | **Tier 3** (locked); Fleksibel = Tier 2 if D4 = yes |
| Property | Property 1 (residence), Property 2 (additional), each **linked to its loan** | Tier 3 |
| Loans | Property loan 1, Property loan 2, Car loan, Personal loan, Education loan, Solar financing | — (liability) |
| Owed to you | System account from contracts (exists) | Not counted as cash |

## 5. Categories: six spending types

Each expense category gets **one spending type** (replaces today's separate essential/fixed ticks). Loan instalments aren't categories: only the interest is spending; the principal reduces debt. They appear in commitments and burn.

| Spending type | Categories |
|---|---|
| **Fixed commitments** | Insurance, Utilities (water & electricity), Phone & internet, Subscriptions, Loan interest (automatic) |
| **Essential variable** | Groceries, Household, Transport (fuel, toll, parking), Medical, Pregnancy & baby care |
| **Family support** | Parents, Household support (see D5) |
| **Discretionary** | Dining out, Shopping, Entertainment, Travel, Gifts & donations |
| **One-off** | Property maintenance, Assessment & quit rent, Car maintenance & road tax, Delivery & hospital, Baby equipment |
| **Business** | Salon (only if you put money into the salon; see D3) |

Income categories: Offshore contract income, Offshore allowances, Dividends, Interest, Rental income (if Property 2 is rented; see D6), Household contribution (D3), Other.

## 6. Goals

| Goal | Target | Notes |
|---|---|---|
| **Emergency fund** | Monthly burn × reserve months (D2), auto-updates | Change: today it's sized on essentials only. For contract income it should cover loans too. Kept in Tier 1 accounts. |
| **Baby Fund** | Sum of a cost plan: check-ups, delivery (government or private hospital), confinement, equipment, first 3 months of baby costs | Target date May 2027 → shows required monthly. Owner fills the amounts. |
| **Car emergency** | From your sheet, RM 300/month | Exists as a normal goal. |
| Later | Investment fund, debt prepayment | Only shown as "unlocked" once the Emergency fund and Baby Fund are fully covered. |

## 7. Forecast & reports

**Forecast (modify)**
- Add **planned future items** without creating a transaction, e.g. "Baby monthly costs RM X from May 2027", "Delivery RM Y in May 2027".
- Show the **no-income table** (3/6/12 months) beside the runway.
- Optional secondary runway including Tier 2 (selling investments).

**Reports (modify)**
- Spending → add a **by spending type** view (the six types).
- Net worth → history split into liquid / investments / EPF / property equity.
- Allocation → add **liquidity tiers** and **currency exposure** (MYR vs USD).
- Debt → add debt service ratio, debt-to-asset, interest and principal paid this year.
- **New: Contract income**: income per contract, days worked vs days off, 12-month average monthly income.

## 8. Modify / keep / remove

| Area | Decision |
|---|---|
| Encryption, backup, offline, double-entry ledger | **Keep** |
| Contracts lifecycle, receivables, cash vs accrual | **Keep**; add status line and contract income report |
| Forecast scenarios, runway, commitments card | **Keep**; add no-income table, planned items, sign-off reserve |
| Accounts | **Modify**: liquidity tiers, property ↔ loan link with equity, LTV |
| Categories | **Modify**: replace defaults with §5 set and spending types; archive unused ones |
| Home | **Modify**: §3 order; 12-month savings rate replaces monthly |
| Emergency fund | **Modify**: target from monthly burn, not essentials only |
| Investments | **Keep**; add currency exposure. Dividends and realised P/L stay |
| Budgets | **Keep**, but only for variable categories (fixed bills are already commitments) |
| Crypto wallet type, BTC/ETH currencies | **Hide** (you hold a Bitcoin ETF, which is a normal US instrument) |
| Bank sync, tax, shared household mode, AI advice | **Not adding**: no practical need, or against the privacy design |

## 9. Decisions needed (with recommended defaults)

| ID | Question | Recommended default |
|---|---|---|
| D1 | Build all of §2–§8 as v1.1? | Yes, in priority order: cash/runway/reserve → baby → debt/property → reports |
| D2 | Reserve months for sign-off reserve and emergency fund | **6 months** of monthly burn (configurable 3–12) |
| D3 | Wife's salon income | **Leave out**; record only money she actually transfers to you as "Household contribution" |
| D4 | Count EPF Akaun Fleksibel as Tier 2 (accessible, but not in runway)? | Yes, as a separate account |
| D5 | Is "bb家用" (RM 2,000) household money you give your wife, or baby costs? | Asking: it decides "Family support" vs "Essential variable" |
| D6 | Is Property 2 rented out? If yes, roughly how much rent? | Asking: rental income changes cashflow and runway |

### Owner decisions (2026-11-29)

| ID | Decision |
|---|---|
| D1 | Build all of it, in the priority order above |
| D2 | Reserve **3–6 months** of monthly burn: 3 = minimum (below it: short), 6 = comfortable target. Emergency fund target = 6 months |
| D3 | Wife's salon income is **not counted at all**, so no household-contribution category and no business type. Spending types are the first five in §5 |
| D4 | EPF Akaun Fleksibel is a separate account: **accessible (Tier 2), not in runway** |
| D5 | "bb家用" RM 2,000 is **household money** → Family support (Household support), not baby costs. Baby costs are planned separately |
| D6 | Property 2 is **not rented**; its mortgage is still being paid. No rental income for now |

## 10. Missing information (please update; historical figures are not assumed)

| Item | Needed for |
|---|---|
| Current balance of each bank / e-wallet / cash | Cash available, runway |
| Each loan: outstanding balance, interest rate, monthly instalment, end date (car, personal, 2 property, education, solar) | Debt totals, interest, payoff, burn |
| Personal loan RM 1,100: still active? (not in your earlier sheet) | Commitments |
| Credit card balances | Liabilities, cash after cards |
| Property 1 & 2: estimated market value | Equity, net worth split |
| EPF current balance (and Akaun Fleksibel amount) | Net worth |
| Investment holdings: units and average cost per holding (Moomoo US/MY, others) | Portfolio, P/L, currency exposure |
| Current contract: on/offshore now, end date; next contract details | Status line, forecast |
| Monthly parents' support and food/household actual amounts | Burn, budgets |
| Baby plan: government or private hospital; rough budget for delivery and equipment | Baby Fund target |

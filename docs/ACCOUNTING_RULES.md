# FinTrack Personal — Accounting Rules

**Status:** Approved (M1, 2026-11-29) · **Rules version:** 1
This document is the single source of truth for every number the app shows. When code and this document disagree, the code is wrong. Every rule has an ID (`AR-x.y`) that tests reference.

---

## 1. Principles

| ID | Rule |
|---|---|
| AR-1.1 | Accuracy before appearance. Show a missing or unknown value as an explicit warning, never as a zero. |
| AR-1.2 | Money is integer minor units. Division and FX conversion round **half-to-even** to the nearest minor unit, and rounding happens once, at the posting. |
| AR-1.3 | All reporting is in base currency MYR unless a view explicitly shows original currency. |
| AR-1.4 | Every figure is a pure function of stored records + `asOf` date + settings. No hidden state. |
| AR-1.5 | Expected income is never cash. Internal transfers are never income or expense. Goal allocations are never assets. |

## 2. Ledger model (D1)

| ID | Rule |
|---|---|
| AR-2.1 | Every transaction has ≥ 2 postings whose `baseAmountMinor` sum to exactly 0. |
| AR-2.2 | Sign convention: **debit = positive, credit = negative.** |
| AR-2.3 | Asset account balance = Σ postings (in account currency). Liability balance shown as a positive "amount owed" = −Σ postings. |
| AR-2.4 | Expense for a period = Σ postings to expense categories in that period. Income = −Σ postings to income categories. |
| AR-2.5 | A posting's account currency balance is authoritative. Base-currency value of an account at `asOf` = balance × FX(`asOf`) (§7). |
| AR-2.6 | `void` transactions and `deleted` transactions contribute nothing. |
| AR-2.7 | Transactions are bucketed into periods by `date`, never by `createdAt`. |

The user never sees debits and credits. Forms map to postings as follows (amount *A* > 0):

## 3. Transaction types → postings

| ID | User action | Postings |
|---|---|---|
| AR-3.1 | **Expense** paid from asset account | `+A` expense category · `−A` asset account |
| AR-3.2 | **Expense on credit card** | `+A` expense category · `−A` credit card (liability grows by A) |
| AR-3.3 | **Income** received | `+A` asset account · `−A` income category |
| AR-3.4 | **Transfer** between own accounts (same currency) | `+A` destination · `−A` source. No category ⇒ zero income/expense impact. |
| AR-3.5 | **Transfer, cross-currency** (MYR → USD broker) | `+A₂` USD dest (base B₂) · `−A₁` MYR source (base B₁). If B₁ ≠ B₂ the difference posts to `FX Gain/Loss` (non-operating). |
| AR-3.6 | **Credit card repayment** | `+A` credit card · `−A` bank. It is a transfer: **no expense** (the expense was recorded at purchase, AR-3.2). |
| AR-3.7 | **Opening balance** | `+A` asset (or `−A` liability) · counter-posting to `Opening Balance Equity`. Excluded from all income/expense. |
| AR-3.8 | **Split transaction** | Multiple category postings + one account posting, e.g. a supermarket receipt split between Groceries and Baby. |
| AR-3.9 | **Refund** | Reverse of the original: `−A` expense category · `+A` account. It reduces expense in the refund's month; it is not income. |
| AR-3.10 | **Balance adjustment** (reconcile to statement) | `±D` account · `∓D` `Balance Adjustment` (operating = false). It must show on the reconcile screen and in monthly reports as a separate line. |

## 4. Loans & credit cards

| ID | Rule |
|---|---|
| AR-4.1 | **Loan disbursement** used to buy a property: `+P` property account (at cost) · `−P` housing loan. Net worth unchanged at purchase (excluding fees). Fees/stamp duty/legal = expense or capitalised to property cost (user chooses per item, default: capitalised). |
| AR-4.2 | **Loan repayment** of instalment *I* = principal *Pr* + interest *In*: `+Pr` loan account · `+In` `Loan Interest` (expense) · `−I` bank. **Only interest is an expense.** Principal is a transfer that reduces debt. |
| AR-4.3 | The repayment form pre-fills the *Pr*/*In* split from `loanTerms` (§4.5). The user can override it to match the bank statement, which is authoritative. |
| AR-4.4 | Late fees / penalty charges: `+F` `Fees & Charges` · `−F` loan or bank. |
| AR-4.5 | Interest calculation for pre-fill: **reducing balance daily**: `interest = round(outstanding × rate/100 × days/365)`, days = since last payment. **Reducing balance monthly**: `outstanding × rate/1200`. **Flat (hire purchase)**: total interest = principal × rate/100 × years, spread over the instalments by Rule of 78 (MY HP convention), so early instalments carry more interest. |
| AR-4.6 | Credit card interest/fees charged by the bank: `+X` `Fees & Charges` · `−X` credit card. |
| AR-4.7 | Credit card balance owed = −Σ postings. A positive Σ (overpaid) is shown as a credit balance, still a liability-class account with negative owed. |

## 5. Assets & investments

### 5.1 Valuation modes

| ID | Mode | Value at `asOf` |
|---|---|---|
| AR-5.1 | `ledger` | Σ postings with `date ≤ asOf` |
| AR-5.2 | `valuation` (EPF, property, other) | Latest valuation *V* with `date ≤ asOf`, **plus** Σ ledger postings dated *after* that valuation and `≤ asOf`. Before the first valuation: Σ ledger postings (cost). |
| AR-5.3 | `holdings` (brokerage, crypto) | Cash part (ledger) + Σ over instruments of quantity(`asOf`) × price(`asOf`) × FX(`asOf`) |

### 5.2 Valuation changes are not income

| ID | Rule |
|---|---|
| AR-5.4 | Entering a new valuation or price **creates no income/expense posting**. The change flows to net worth only, and is reported as "Market movement" in the net worth bridge (§10.3). |
| AR-5.5 | For audit, a `revaluation` transaction (`±Δ` account · `∓Δ` `Unrealised Revaluation`, operating = false) **may** be generated on valuation entry, so that ledger Σ = valuation. Recommended: generate it. It must stay excluded from income, expense and savings rate. |
| AR-5.6 | **EPF**: statement balance is entered as a valuation. Voluntary self-contributions (i-Saraan / self) = transfer bank → EPF (AR-3.4). Employer contributions and dividends are captured implicitly by the next statement (D11). Available cash is never affected by EPF valuation. |

### 5.3 Investment trades (D5: weighted average cost)

Per (account, instrument) the app tracks `qty` and `costBaseMinor` (total cost in instrument currency).

| ID | Event | Holdings effect | Ledger postings |
|---|---|---|---|
| AR-5.7 | **Buy** q @ p, fees f | qty += q; cost += q·p + f | `+(q·p+f)` securities-at-cost sub-ledger · `−(q·p+f)` cash sub-ledger (same account). Zero change to account total, zero income/expense. |
| AR-5.8 | **Sell** q @ p, fees f | avgCost = cost/qty; costRemoved = round(avgCost × q); qty −= q; cost −= costRemoved | proceeds = q·p − f → `+proceeds` cash · `−costRemoved` securities-at-cost · `∓(proceeds − costRemoved)` `Realised Investment Gain/Loss` |
| AR-5.9 | Realised gain/loss is **non-operating**: shown in investment performance, excluded from monthly income, expenses and savings rate. |
| AR-5.10 | **Dividend** received in cash: `+D` brokerage/bank · `−D` `Dividends` (income, operating, flagged passive). It counts as income. Withholding tax (e.g. 30% US): record gross, with tax as an expense posting to `Fees & Charges` or a dedicated `Withholding Tax` category. |
| AR-5.11 | **Dividend reinvested (DRIP)**: dividend income posting + buy trade at the reinvestment price. |
| AR-5.12 | **Stock split** n:m: qty × n/m, cost unchanged. No postings. |
| AR-5.13 | Unrealised P/L per holding = market value − costBase (both in instrument currency, then converted at FX(`asOf`)). Currency effect is shown separately: `MV×FX_now − cost×FX_at_cost`, split into price effect and FX effect. |
| AR-5.14 | Selling more than held → validation error. Short positions are not supported. |
| AR-5.15 | Missing price → value at cost with a "stale price" warning (AR-1.1). A price older than 31 days is also flagged stale. |

**Implementation decision (Phase 04, 2026-11-29):** trades are `trade` transactions whose entry carries side, quantity, price and fees; the separate `trades` store is not used. Cash moves against the account's `securities` sub-ledger (no category posting). **Realised P/L (AR-5.8) is computed from the trade sequence at read time and is not posted to the ledger.** It stays non-operating (AR-5.9), and editing an earlier trade can't leave stale gain postings behind. **Revaluation transactions (AR-5.5) are not generated:** valuation-mode values come from AR-5.2 directly.

**Implementation note on AR-5.7:** each `brokerage`/`crypto_wallet` account has two internal sub-ledgers: `cash` and `securitiesAtCost`. Postings carry a `subLedger` tag. Account value = cash + market value of holdings. Securities at cost is only used to make the ledger balance and to compute realised gains.

## 6. Offshore contract income

### 6.1 Lifecycle

```text
 expected ──► confirmed ──► earned ──► received
     │            │            │  ▲         (partial receipts allowed;
     └──────┬─────┴──────┐     │  │          status = received when Σ receipts ≥ net)
            ▼            ▼     └──┘
        cancelled    cancelled  (earned → cancelled = write-off, see AR-6.7)
```

Allowed backward moves: confirmed → expected, earned → confirmed (undo), each with a reason recorded in `history`.

### 6.2 Rules

| ID | Rule |
|---|---|
| AR-6.1 | **Expected** and **Confirmed**: no ledger postings. They affect the forecast only (§10). They never change cash, net worth or income. |
| AR-6.2 | **Earned**: creates a `contract_earned` transaction: `+N` system `Receivables` account (in contract currency) · `−N` `Offshore Contract Income`. Income is **recognised in the month earned** (accrual) and appears in the Monthly Income report with an "unpaid" badge. Available cash is unchanged. |
| AR-6.3 | **Received** (full or partial amount R into bank): `contract_receipt` transaction: `+R` bank · `−R` Receivables. This is a transfer, so income is **not counted again**. |
| AR-6.4 | **Received directly from Confirmed/Expected** (skipping Earned): the app creates the Earned transaction and the Receipt transaction together, both dated the receipt date. Income and cash are recognised in the same month. |
| AR-6.5 | If the received amount ≠ net (FX difference, unexpected deduction): the difference posts to `FX Gain/Loss` (currency difference) or to a deduction expense category chosen by the user. Receivables for the contract must end at exactly 0. |
| AR-6.6 | Gross vs net: income is recognised at **net**. When gross and deductions are known, the deduction can optionally be split: `−G` income · `+Dd` deduction expense (e.g. `Tax Withheld`), so that net = G − Dd. Default is net only. |
| AR-6.7 | **Cancel from earned** (client never pays): reverse the outstanding receivable: `+X` `Bad Debt` (expense, operating) · `−X` Receivables, dated the cancellation. Earlier months are not rewritten. |
| AR-6.8 | **Headline net worth excludes receivables** (D4). Reported separately as `Receivables` and `Net worth incl. receivables`. |
| AR-6.9 | **Income report views:** "Earned income" (accrual, AR-6.2) and "Cash received" (cash basis, AR-6.3). Monthly summary defaults to **cash received**, because for irregular income this is what drives spending decisions. The user can toggle the view. Savings rate always states which basis it uses. |

## 7. Currency

| ID | Rule |
|---|---|
| AR-7.1 | Base currency MYR. Each account has one currency. Category postings are in MYR (the base amount of the foreign posting). |
| AR-7.2 | At entry, each foreign posting stores `fxRate` and `baseAmountMinor` using the rate effective on the transaction `date`. These are **frozen**: later rate edits do not rewrite history. |
| AR-7.3 | Balance-sheet values (net worth, account values) convert the foreign balance at FX(`asOf`), the latest rate ≤ `asOf`. The difference between historical base cost and the current translation is "FX translation" in the net worth bridge. It is not income. |
| AR-7.4 | No rate available → block saving a foreign transaction until a rate is entered. On the balance sheet, show a "missing FX" warning and exclude the amount from totals, displayed as excluded. |
| AR-7.5 | Rates are entered as MYR per 1 unit of foreign currency. |

## 8. Goals (earmarks)

| ID | Rule |
|---|---|
| AR-8.1 | A goal's saved amount = Σ allocations to it (across accounts) in MYR at FX(`asOf`). Goals hold no money of their own. |
| AR-8.2 | Goal amounts are **never added** to assets or net worth. The balance sheet shows accounts; goals are a lens on part of those balances. |
| AR-8.3 | Σ allocations on an account ≤ account balance. If the balance later falls below its allocations (spending, market drop), the app shows an "over-allocated by X" warning on the account and its goals. It **does not** silently reduce allocations, and the progress bar shows the covered amount: `min(allocated, balance share)`. |
| AR-8.4 | Over-allocation resolution: goals are reduced pro-rata, or by lowest priority first, on user action only. |
| AR-8.5 | **Unallocated cash** = Σ liquid balances − Σ allocations on liquid accounts. Shown on the goals page and dashboard as "Free to spend / allocate". |
| AR-8.6 | Contribution = allocation event (+). Optionally paired with a real transfer (e.g. move RM500 from Current to Savings and allocate it to Baby Fund) in a single action producing a transfer transaction + allocation event. |
| AR-8.7 | Progress % = saved / target, capped at 100% for display (overshoot shown separately). |
| AR-8.8 | Estimated completion date: remaining / plannedMonthly → months, added to today. If plannedMonthly = 0, use the trailing 3-month average net allocation. If that is ≤ 0 → "Not on track", no date. |
| AR-8.9 | Required monthly to hit target date = remaining / months until targetDate (ceil to the minor unit). |
| AR-8.10 | **Emergency fund** target (auto mode) = `targetMonthsOfExpenses` × average monthly essential expenses (§10.4). Allocation to it should come from liquid accounts. Allocations from non-liquid accounts trigger a warning. |

## 9. Duplicate prevention

| ID | Rule |
|---|---|
| AR-9.1 | Each form opening generates a `clientRequestId`. Saving twice with the same id updates and does not create a second record (double-tap safe). The save button is disabled during the write. |
| AR-9.2 | On save, the app warns (without blocking) if a non-deleted transaction exists with the same account, same amount, same type and date within ±`duplicateWindowDays` (default 3). |
| AR-9.3 | Confirming a recurring due item is idempotent per `(templateId, dueDate)`. |
| AR-9.4 | Restore is replace-only in v1 (no merge), so restore cannot produce duplicates. |

## 10. Derived figures

### 10.1 Balance sheet at `asOf`

```text
Total assets       = Σ value(asset accounts, excl. Receivables)           [AR-5.1–5.3]
Total liabilities  = Σ owed(liability accounts)                           [AR-2.3]
Net worth          = Total assets − Total liabilities                     [headline, D4]
Receivables        = value(Receivables accounts)
Net worth incl. rec= Net worth + Receivables
Available cash     = Σ value(accounts where liquid = true)
Investment value   = Σ value(brokerage, crypto_wallet) + Σ value(fixed_deposit)?  → see note
```

Note: **Investment value** = brokerage + crypto + unit trusts. EPF and property are shown separately, with fixed deposits under "Cash & deposits". Credit card balances are **not** subtracted from available cash. They appear in liabilities, and the dashboard shows "Available cash after card balances" as a secondary figure.

### 10.2 Monthly summary (month M, cash basis default)

```text
Income        = −Σ postings to operating income categories, dated in M
Expenses      =  Σ postings to operating expense categories, dated in M
Net cashflow  = Income − Expenses
Savings rate  = Net cashflow / Income   (blank if Income = 0, never ÷0 or −∞)
```

Basis note: in cash-basis view, `Offshore Contract Income` is replaced by Σ `contract_receipt` amounts in M. In accrual view, earned postings are used. Non-operating categories (opening, realised gain, revaluation, FX, adjustment) are listed below the line as "Other movements".

### 10.3 Net worth bridge (period P→Q)

```text
Opening net worth
 + Operating income − operating expenses
 + Realised investment gain/loss
 + Market movement (price & valuation changes)
 + FX translation
 + Balance adjustments
 + Opening balances entered in period
 = Closing net worth            (must reconcile to 0 sen; a test asserts it)
```

### 10.4 Expense baselines

- **Average monthly essential expenses** = mean of the last 6 complete months of postings to categories with `essential = true`, excluding one-offs flagged `nonRecurring`. With < 6 months of data: use the essential budget total, or the available months with a "low data" badge.
- **Fixed monthly expenses** = Σ active recurring templates whose category is `fixed`, plus loan instalments (from `loanTerms`) and card minimums when set.

## 11. Cashflow forecast

### 11.1 Horizon & granularity

12 calendar months starting from the current month (the current month's remainder, then 11 full months). Month buckets use `monthStartDay`.

### 11.2 Opening position

`Opening cash = Available cash at today` (AR-10.1). Receivables are **not** in opening cash; they enter as inflows on their expected pay date.

### 11.3 Inflows per scenario (D10)

| Source | Conservative | Base | Optimistic |
|---|---|---|---|
| Earned (receivable outstanding) | at expectedPayDate **+ delay** (default +1 month) | at expectedPayDate | at expectedPayDate |
| Confirmed contracts | at expectedPayDate + delay | at expectedPayDate | at expectedPayDate |
| Expected contracts | excluded | **excluded** (roadmap rule) | included at `net × probability%` (or 100% if `optimisticUseProbability=false`) |
| Recurring income templates (`forecastInclude`) | included | included | included |
| Cancelled | excluded | excluded | excluded |

Expected pay dates in the past for unpaid items are moved to the current month (base/optimistic) or next month (conservative), and flagged "overdue".

Foreign-currency contracts convert at today's FX (AR-7.3). The conservative scenario may apply an FX haircut (setting, default 0%).

### 11.4 Outflows (all scenarios)

| Source | Rule |
|---|---|
| Recurring expense templates (`forecastInclude`) | at each scheduled date. Estimated amounts use the template amount |
| Loan instalments | from `loanTerms` each `paymentDay` until payoff. **Total instalment** is the cash outflow; the interest/principal split is shown for information |
| Credit card | current outstanding balance as an outflow in the next month (assume full payment), unless a minimum-payment plan is set |
| Variable spending | trailing-6-month average of operating expense categories **not** covered by recurring templates or loans. Conservative × (1 + uplift%) |
| Planned one-off items | user-entered future items (e.g. "Hospital delivery RM8,000 in Mar 2027") stored as recurring templates with `count = 1` |
| Goal contributions | **not** outflows. Allocations do not move cash out of the liquid pool. Transfers to non-liquid accounts (e.g. investing monthly into broker) **are** outflows when set as recurring templates targeting non-liquid accounts |

### 11.5 Projection

```text
For each month m:
  closing_cash[m] = opening_cash[m] + Σ inflows[m] − Σ outflows[m]
  opening_cash[m+1] = closing_cash[m]
```

Each inflow/outflow line keeps a reference to its source record (contract id, template id, loan id or "variable baseline"), so every month cell is drillable (AR-1.4, PRD NFR-04).

Warnings: any month with `closing_cash < 0` → "Shortfall in <month>". Closing cash below `emergency target` → amber.

### 11.6 Emergency fund runway

```text
Runway (months) = Available cash / Average monthly essential expenses        [no-income runway]
Runway incl. obligations = months until closing_cash < 0 when the projection
                           runs with ZERO contract income and all outflows (fixed + variable)
```

Both are shown. The headline is the second ("If no new contract, you can last ~X.X months"), with one decimal. If cash never runs out within 12 months, show "12+ months" and extend the calculation up to 60 months.

## 11a. Splitting income (v1.8, owner plan 2026-12-03)

- A split decides what a payment that has **already arrived** is for. Expected or unconfirmed contracts are never split or counted.
- Order: (1) living costs until the next confirmed/earned payment (default 3 months when none), from the no-contract projection without goal cost plans; cash no goal has claimed counts first · (2) emergency fund up to the reserve minimum · (3) baby fund: remaining × gap ÷ months to due (all of it when due before the next payment) · (4) sinking funds, same rule (12 months when undated; a passed date rolls to next year) · (5) emergency fund up to the reserve target · (6) the rest: `investPct` (default 70%) to long-term investment/savings, the remainder free to spend.
- Lines 2–6 (except free) are goal earmarks (§8): not expenses, not assets, never counted twice. Living and free stay as ordinary cash.
- Free to spend = liquid cash no goal has claimed − living costs until the next payment (never negative).
- Once a split exists, emergency cash for the reserve status is the emergency fund's earmarks; an auto-sized emergency fund's target equals the reserve target.

## 12. Rounding & display

- Display: `RM 1,234.56`. Negatives as `−RM 1,234.56`, in red only for genuinely negative values (shortfalls, losses), not for normal expenses.
- Percentages to 1 dp.
- Totals are computed from unrounded minor units, then formatted. Never sum displayed values.

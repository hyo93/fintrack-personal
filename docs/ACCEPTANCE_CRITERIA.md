# FinTrack Personal — Acceptance Criteria

**Status:** Approved (M1, 2026-11-29)
A milestone is accepted only when **every** criterion below is verified and recorded in [TEST_PLAN](TEST_PLAN.md) with a pass result. Criteria marked 🔒 are release-blocking even if everything else passes. IDs `AC-<milestone>.<n>`.

---

## M1 — Specifications approved (Phase 01)

| ID | Criterion | Verified by |
|---|---|---|
| AC-1.1 | All six spec docs exist and cross-reference each other | Review |
| AC-1.2 | PRD decisions D1–D12 are each marked Approved or Overridden | Owner sign-off in PRD §8 |
| AC-1.3 | Every roadmap accounting scenario maps to an AR rule and a TEST_PLAN case | TEST_PLAN traceability table |
| AC-1.4 | Every store in DATABASE_SCHEMA is used by at least one feature, and every feature's data has a store | Review |
| AC-1.5 | No open "TBD" in any spec | `grep -ri tbd docs/` returns nothing |

## M2 — Foundation & data security (Phase 02)

| ID | Criterion |
|---|---|
| AC-2.1 🔒 | Data entered persists across reload, tab close and browser restart |
| AC-2.2 🔒 | After the first load, the app loads and is fully usable with the network disabled (DevTools offline + airplane mode on phone) |
| AC-2.3 🔒 | Encrypted export → wipe site data → restore → all record counts and a canonical checksum match the original |
| AC-2.4 🔒 | Restore with a wrong passphrase fails with a clear message and writes nothing |
| AC-2.5 🔒 | A backup file with 1 byte altered fails to restore (integrity) |
| AC-2.6 🔒 | Raw IndexedDB contents (DevTools) show no plaintext amounts, names, payees or notes |
| AC-2.7 🔒 | A migration test from schema v1 fixture → v2 test migration preserves all records; a deliberately failing migration rolls back to the pre-migration state |
| AC-2.8 | Auto-lock after the configured idle time drops the key; data is unreadable until unlock |
| AC-2.9 | Recovery key unlocks when the passphrase is "forgotten"; passphrase change keeps data readable |
| AC-2.10 | Layout usable at 360px and 1280px; Lighthouse PWA installable |
| AC-2.11 | CSP active; no console CSP violations; no network requests after load except the service worker update check |

## M3 — Core financial management (Phase 03)

| ID | Criterion |
|---|---|
| AC-3.1 🔒 | Create, edit, void, delete (and undo) work for expense, income, transfer, card payment and split |
| AC-3.2 🔒 | Transfers and card repayments produce zero change to monthly income and expenses (TC-01, TC-05) |
| AC-3.3 🔒 | Account balances equal Σ postings for every account in the canonical fixture |
| AC-3.4 🔒 | Monthly summary totals equal the sum of the listed transactions for that month (drill-down sum = headline) |
| AC-3.5 🔒 | Double-tapping Save creates one record; re-confirming a recurring due item creates no second record |
| AC-3.6 | Duplicate warning appears for same account/amount/type within 3 days |
| AC-3.7 | Budget vs actual matches category totals; copy last month works |
| AC-3.8 | Reconcile flow posts an adjustment that brings the balance to the statement figure, shown separately in reports |
| AC-3.9 | Cross-currency transfer stores the FX rate and base amounts; the ledger balances to 0 sen |
| AC-3.10 | Expense entry from FAB to saved in ≤ 4 interactions with defaults |

## M4 — Assets, investments & liabilities (Phase 04)

| ID | Criterion |
|---|---|
| AC-4.1 🔒 | Net worth = assets − liabilities for the fixture at 3 different `asOf` dates, matching hand-calculated values |
| AC-4.2 🔒 | Price/valuation updates change net worth and **never** change income, expenses or savings rate (TC-02, TC-07) |
| AC-4.3 🔒 | Loan payment splits principal (reduces the loan) and interest (an expense) (TC-03) |
| AC-4.4 🔒 | Credit card purchase raises expense + liability; repayment lowers cash + liability, with no second expense (TC-04, TC-05) |
| AC-4.5 | Weighted average cost and realised P/L match a hand-calculated multi-buy/partial-sell example |
| AC-4.6 | USD holdings value with today's FX; P/L splits price vs FX effect |
| AC-4.7 | Missing price/FX shows a warning and the value is excluded or at cost, never zero |
| AC-4.8 | Loan amortisation pre-fill matches a bank statement sample within RM 0.05 per instalment (daily reducing) |
| AC-4.9 | EPF valuation entry doesn't change available cash |

## M5 — Offshore income & forecast (Phase 05)

| ID | Criterion |
|---|---|
| AC-5.1 🔒 | Expected/Confirmed contracts change neither cash, net worth nor income |
| AC-5.2 🔒 | Earned contract shows in Receivables, not Available cash (TC-06) |
| AC-5.3 🔒 | Received contract increases the bank balance and clears the receivable; income is not double-counted |
| AC-5.4 🔒 | Base scenario excludes Expected contracts; conservative applies the delay and uplift; optimistic includes probability-weighted Expected |
| AC-5.5 🔒 | Every forecast cell drills down to source lines that sum to the cell |
| AC-5.6 | Loan instalments and recurring items fall in the correct month for 12 months, including month-end days (31st → 30 Nov, 28/29 Feb) |
| AC-5.7 | Runway figures match a hand-calculated fixture |
| AC-5.8 | Partial payments and FX difference on receipt leave the receivable at exactly 0 |
| AC-5.9 | Overdue earned contracts are flagged and moved forward in the forecast |

## M6 — Goals (Phase 06)

| ID | Criterion |
|---|---|
| AC-6.1 🔒 | Allocating to goals leaves net worth and total assets unchanged |
| AC-6.2 🔒 | Allocations cannot exceed the account balance at creation; a later shortfall shows an over-allocation warning |
| AC-6.3 | Progress %, required monthly and estimated completion match formulas AR-8.7–8.9 |
| AC-6.4 | Free-to-allocate = liquid balances − liquid allocations |
| AC-6.5 | Editing target/plan recalculates immediately; history of allocations is preserved |

## M7 — Dashboard & reports (Phase 07)

| ID | Criterion |
|---|---|
| AC-7.1 🔒 | Every dashboard KPI equals its report/detail-page counterpart for the fixture (reconciliation test) |
| AC-7.2 🔒 | Net worth bridge reconciles opening → closing to 0 sen |
| AC-7.3 | Charts update without reload after a data change |
| AC-7.4 | Period selector works on every report; custom range respects boundaries inclusively |
| AC-7.5 | Snapshots equal a full recomputation ("Rebuild history" diff = 0) |
| AC-7.6 | Dashboard renders < 2 s with the 10k-transaction fixture on a mid-range phone |

## M8 — Release (Phase 08)

| ID | Criterion |
|---|---|
| AC-8.1 🔒 | All TEST_PLAN accounting cases pass in CI |
| AC-8.2 🔒 | No open critical/high data-loss or calculation bugs |
| AC-8.3 🔒 | Repo scan: no `*.fintrack.json`, no tokens, no real financial data in the public repo history |
| AC-8.4 🔒 | Recovery drill: fresh device + backup file + passphrase → full restore |
| AC-8.5 | User guide, backup & recovery guide and known issues list published in `docs/` |
| AC-8.6 | Deployed to GitHub Pages from a tagged release; installs as a PWA on Android and iOS |

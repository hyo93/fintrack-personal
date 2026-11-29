# FinTrack Personal — Product Requirements Document

**Status:** Approved (M1, 2026-11-29) · **Version:** 0.1 · **Date:** 2026-11-29
**Related:** [SYSTEM_ARCHITECTURE](SYSTEM_ARCHITECTURE.md) · [DATABASE_SCHEMA](DATABASE_SCHEMA.md) · [ACCOUNTING_RULES](ACCOUNTING_RULES.md) · [UI_SPECIFICATION](UI_SPECIFICATION.md) · [ACCEPTANCE_CRITERIA](ACCEPTANCE_CRITERIA.md)

---

## 1. Problem

The user is a Malaysian offshore contract worker with irregular income. Income arrives in lumps, often weeks after the work is done, and future contracts are uncertain. Spreadsheets and generic budgeting apps fail on three points:

1. They treat "I've been told I'll get paid" the same as "money is in the bank".
2. They double-count transfers, credit card repayments and savings goals.
3. They cannot answer the core question: **"If no new contract comes, how many months can the family last?"**

## 2. Product goal

A private, offline-first web app that gives an **accurate picture of current finances** and a **traceable 12-month cashflow forecast**, with no external database or server.

## 3. Users

| User | Description |
|---|---|
| Primary | The owner. Single user, single household. Uses phone (on rig / offshore, often offline) and laptop (onshore). |
| Secondary (future) | Spouse, read-only or shared via backup file. Not in v1. |

Multi-user, multi-household and accountant access are **out of scope**.

## 4. Scope (v1.0)

| # | Module | Phase | Summary |
|---|---|---|---|
| F1 | App shell, storage, security | 02 | PWA, IndexedDB, at-rest encryption, encrypted backup/restore |
| F2 | Accounts | 03 | Cash, bank, e-wallet, brokerage cash, credit card |
| F3 | Transactions | 03 | Income, expense, transfer, split, recurring templates |
| F4 | Categories & budgets | 03 | Hierarchical categories, monthly budget vs actual |
| F5 | Investments | 04 | Bursa shares, US stocks/ETFs, crypto, unit trusts; trades, prices, dividends |
| F6 | Other assets | 04 | EPF/KWSP, properties, other assets with valuations |
| F7 | Liabilities | 04 | Housing/car/personal loans, credit cards, other debts |
| F8 | Net worth | 04 | Balance sheet at any date |
| F9 | Contract income | 05 | Offshore contracts with lifecycle Expected → Confirmed → Earned → Received / Cancelled |
| F10 | Cashflow forecast | 05 | 12-month projection, 3 scenarios, emergency runway |
| F11 | Goals | 06 | Emergency, Baby, Renovation, Investment, General savings — as earmarks on real money |
| F12 | Dashboard & reports | 07 | KPIs, charts, period selection, net worth history |
| F13 | Multi-currency | 03–04 | Base MYR; USD, SGD etc. with manual FX rates |

### Out of scope for v1

- Bank feed / automatic bank import (CSV import is a v1.1 candidate).
- Live market prices or FX from APIs (manual entry only — keeps the app offline and private).
- Automatic cross-device sync (manual encrypted backup/restore only).
- Tax computation (LHDN). Categories will be tax-tag-ready for later.
- Bill payment, any money movement.

## 5. Core user stories

| ID | As the owner I want to… | So that… |
|---|---|---|
| US-01 | record an expense in under 10 seconds on my phone | I actually keep records |
| US-02 | move money between my accounts without it showing as spending | my expense totals are true |
| US-03 | pay my credit card bill without the purchases being counted twice | my monthly spending is correct |
| US-04 | log a contract when the agency first mentions it | I can see possible future income without believing it's real |
| US-05 | mark a contract as earned when I finish the hitch | I know what I'm owed |
| US-06 | mark it received when it hits my bank, and have the bank balance update | cash is always real |
| US-07 | see how many months my family can last on current cash with no new work | I can decide whether to take the next contract |
| US-08 | see conservative / base / optimistic 12-month projections | I can plan big expenses (baby, renovation) |
| US-09 | update my EPF balance from the statement | my net worth is accurate without faking income |
| US-10 | record a mortgage payment and have principal and interest split | I see true interest cost and true debt |
| US-11 | earmark money for the baby fund without it inflating my net worth | goals don't lie |
| US-12 | export an encrypted backup and restore it on another device | I never lose data |
| US-13 | see where every dashboard number comes from | I trust the figures |
| US-14 | record stock buys/sells and dividends in MYR or USD | I see real portfolio performance |

## 6. Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-01 | Works fully offline after first load (PWA). |
| NFR-02 | No financial data ever leaves the device except as a user-initiated encrypted backup. |
| NFR-03 | Money is stored as integers in minor units (sen / cents). No floating-point money arithmetic. |
| NFR-04 | Every computed figure can be drilled down to the records that produced it. |
| NFR-05 | Usable on a 360px-wide phone screen and on desktop. |
| NFR-06 | Cold start to usable dashboard < 2 s on a mid-range phone with 10,000 transactions. |
| NFR-07 | Schema upgrades are versioned and never silently drop records (backup taken automatically before migration). |
| NFR-08 | No build step required to deploy; plain ES modules served by GitHub Pages. |
| NFR-09 | All accounting and forecast logic lives in pure, unit-testable functions. |
| NFR-10 | English UI; amounts formatted `RM 1,234.56`; dates `29 Nov 2026`; timezone Asia/Kuala_Lumpur. |

## 7. Success measures

- All accounting test cases in [TEST_PLAN](TEST_PLAN.md) pass.
- Owner uses it as the sole finance record for 3 consecutive months.
- Dashboard net worth reconciles to account statements within RM 1 at each month end.
- A full restore from backup on a clean browser reproduces identical totals.

## 8. Decisions requiring approval (M1 gate)

Each has a recommended default that the rest of the specs assume.

**2026-11-29: D1–D12 all approved by the owner as recommended.** **D13 (hosting), decided 2026-11-29:** the code repo `fintrack-personal` is public and served by GitHub Pages, deployed by GitHub Actions after tests pass. The repo contains code and docs only; financial data never leaves the device, and backups go to the private `fintrack-backups` repo.

| ID | Decision | Recommended default | Alternative |
|---|---|---|---|
| D1 | Ledger model | **Simplified double-entry** — every transaction is a set of postings that sum to zero. Hidden from the UI. | Single-entry with special-case logic for transfers/cards/loans (more bugs). |
| D2 | Data at rest | **Encrypt records in IndexedDB** with a key derived from a passphrase; unlock once per session. | Plaintext IndexedDB + backups encrypted only. Simpler, but anyone with the browser can read it, and all your `*.github.io` sites share one storage origin. |
| D3 | Forgotten passphrase | **Data is unrecoverable** (no backdoor). Mitigated by a printed recovery key generated at setup. | — |
| D4 | Earned-but-unpaid income in net worth | **Excluded from headline net worth**, shown as a separate "Receivables" line and as "Net worth incl. receivables". | Include in headline (strict accrual accounting). |
| D5 | Investment cost basis | **Weighted average cost** per instrument per account. | FIFO lots. |
| D6 | Recurring transactions | **Generate "due" items the user confirms** — never auto-post. | Auto-post on due date. |
| D7 | Prices & FX | **Manual entry** with date. | Optional fetch from a free API (breaks offline/privacy principle). |
| D8 | Deletion | **Soft delete** (tombstone + audit log), purgeable in Settings. | Hard delete. |
| D9 | GitHub backup | **v1: download/upload file manually** (user commits it to the private repo). v1.1: optional push via fine-grained token. | Token-based push in v1. |
| D10 | Conservative scenario | Earned + Confirmed income only, every payment delayed **+1 month**, variable spending **+10%**. All three parameters editable. | Other parameters. |
| D11 | EPF employer contributions | Recorded only via EPF statement valuation (not as income). Voluntary self-contributions are transfers. | Book employer share as non-cash income. |
| D12 | Tech stack | **Vanilla JS ES modules, no framework, no build.** Charts via one vendored library (uPlot or Chart.js). Tests via `node --test`. | Preact/Lit via CDN. |

## 9. Backlog: ideas from the reference app (edwardDev89/fintrack, reviewed 2026-11-29)

| Idea | Phase |
|---|---|
| Home greeting with a one-line change summary ("Net worth is up RM 1,343 since Sep") | 07 |
| Allocation as a top-5 + Others stacked bar, opened inside its card | 07 |
| Solid top bar and safe-area spacing so iOS Home Screen apps clear the status bar | 05 (done) |
| User guide: the Home Screen app and Safari keep separate storage on iPhone | 08 |
| Show loan progress as "Instalment 23/60" when the term is known | 05 |

## 10. Glossary

| Term | Meaning |
|---|---|
| Available cash | Sum of balances of accounts flagged `liquid` (cash, bank, e-wallet). Excludes brokerage cash, EPF, receivables. |
| Receivable | Contract income in status Earned — work done, not paid. |
| Hitch | One offshore rotation / contract period. |
| Earmark / allocation | Portion of an existing account balance assigned to a goal. Not a separate asset. |
| Valuation | A dated statement of market value for an asset (EPF statement, property valuation, share price). |
| Base currency | MYR. All totals are reported in base currency. |
| Minor units | Integer sen/cents. RM 12.34 is stored as `1234`. |

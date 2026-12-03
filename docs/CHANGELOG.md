# Changelog

## 1.8.0 — 2026-12-03

- **Split income** (owner plan): when a payment arrives (contract payment or income into a ringgit bank, cash or e-wallet account), FinTrack recommends how to split it, with the reason for each line: living costs until the next confirmed payment (3 months if none) → emergency fund to the 3-month minimum → baby fund (what keeps it on track for the due date) → sinking funds → emergency fund to 6 months → what's left: 70% long-term investment / savings, 30% free to spend. Every amount can be changed, with the impact shown live; the total can't exceed the payment.
- Splits set money aside for goals; they are not spending. Each line is Planned until you keep it where it is or move it to another account (recorded as a transfer). History with change and undo; transactions are never changed.
- Home: **Cash ≠ free to spend** tile (set aside · living costs until next payment · free), with a prompt for payments not split yet. Recording a contract payment offers **Split it**.
- Goals: new **Sinking fund** type for yearly costs (rolls to next year after the due date); **Long-term investment & savings** goal needs no target. An auto-sized emergency fund now uses the same target as the emergency reserve.
- Once a split exists, the emergency reserve counts the emergency fund's money only, not all spare cash.
- Database version 2 (new `incomePlans` store; existing data untouched).

## 1.7.3 — 2026-12-01

- Computer: the side menu scrolls on its own and is a little more compact, so Settings and Lock are reachable on shorter screens; the current page stays in view.

## 1.7.2 — 2026-12-01

- Sync also checks every minute while the app is on screen, so a computer left open picks up phone entries without Sync now. It downloads and merges only when the synced file has changed.

## 1.7.1 — 2026-12-01

- Fix: updates that finished downloading earlier now show the Reload prompt on next open, and the app checks for updates whenever it comes back to the front.

## 1.7.0 — 2026-12-01

- Sync between devices (opt-in, Settings → Sync between devices). Data is encrypted with the app passphrase and stored as `sync/fintrack-sync.json` in the owner's private GitHub repo, using a fine-grained token kept encrypted on each device. Syncs on unlock, a few seconds after each change, on returning to the app and when back online. Records merge one by one: the newer copy wins and deletes carry over. A local snapshot is taken before a device's first sync.
- CSP allows https://api.github.com (sync only).

## 1.6.1 — 2026-12-01

- While unlocked, Export backup and Restore no longer ask for a passphrase: the one you unlocked with is used (kept in memory only until the app locks). Restore asks only when a backup was made with a different passphrase.

## 1.6.0 — 2026-12-01

- Simpler restore on a new device: Restore from a backup asks only for the file and its passphrase, then opens the app. That passphrase becomes the app passphrase; no separate setup or recovery-key step.
- Backups use your app passphrase (asked once and checked), so there's one passphrase to remember.
- Settings → Security: New recovery key (optional), for devices set up by restoring.
- Now served at https://fintrack.moorebrowart.de.

## 1.5.1 — 2026-12-01

- Commitments fits the phone screen: the header card no longer runs off the right edge, and each row keeps its amount box beside the name instead of below it.
- Pay all bills and Pay all loans buttons on their own cards, using the account chosen at the top.

## 1.5.0 — 2026-12-01

- Commitments: Pay all. Choose the account once, tap Pay all, then tap again to confirm; every unpaid loan and bill this month is recorded at its planned amount from that account. Items in another currency are listed to pay one by one. The account is remembered on this device.

## 1.4.2 — 2026-12-01

- Fix: Pay on a loan in Commitments no longer says “Card payments must go to a credit card account”. The app picks loan or card payment from the account being paid.

## 1.4.1 — 2026-12-01

- Commitments: Pay / Paid is back (owner request). Pay opens the payment pre-filled with the planned amount; change it to what you actually paid. Paid shows that confirmed amount for this month, and the header shows how many loans and bills are paid and how much is confirmed.
- Home commitments tile shows paid this month again.

## [Unreleased]

## [1.4.0] — 2026-11-30

Financial security first (owner brief, 2026-11-30).

### Added
- **Home headline**: Safe / Needs attention / Action needed, with why and what to do, from the emergency reserve; links to the sign-off simulator and what-if.
- **Survival budget**: loans + fixed bills + essential day-to-day only. Runway shown both as usual and on the survival budget.
- **Sign-off simulator** (Forecast → "Can I sign off?"): 1, 3, 6, 9 or 12 months without work; cash left as usual vs survival, against a 3-month essentials cushion, with plain advice. No contract is assumed.
- **What-if** page: a one-off or monthly spend, before → after for cash, both runways, emergency reserve, lowest cash and cash in 12 months, and whether it touches the baby fund. Nothing is recorded.
- **Contract history & earnings**: days worked (sign-on to sign-off, or actual working days), time between contracts, date paid, average per contract and per day, income and days per year, last 12 months.
- **Monthly review**: income, spending, change in cash, debt paid down, investments & EPF, net worth, baby fund, runway, big costs in the next 60 days, and a better / steady / worse verdict.
- **Baby cost plan**: each item has an expected date and an amount paid so far. Unpaid dated items appear in the forecast; paid amounts count toward the goal.

### Changed
- **Emergency reserve** is measured on survival (essential) spending and kept separate from the baby fund: money set aside for goals isn't counted as emergency cash, and baby costs are no longer added on top.
- Fewer reminders: the storage notice shows once ("Got it"); the debt line under net worth is gone.
- Contract form says Sign-on / Sign-off.

## [1.3.0] — 2026-11-30

### Changed (owner feedback)
- **Commitments** no longer track paid / not paid (they're fixed and always paid). Each item shows when it falls due ("Due 15th", or the next date for yearly bills); the Pay / Set aside buttons and the paid progress are gone. The header and Home tile show the next item due.

### Added
- **Goals: "Saved so far"** on each goal's page: type what you've already saved and it's stored straight away. Money set aside in tracked accounts still counts on top and can't be typed below.
- **Goals tile on Home**: every goal's progress bar, percent and amount.

## [1.2.0] — 2026-11-29

### Added
- **Commitments** tab (bottom bar on phones; Wealth moved to More): every monthly commitment in one place: edit loan instalments, bill amounts, budgets and savings plans inline, add new ones, stop bills, and see what's paid this month and what's still to pay.
- **Visual dashboard** on Home: runway gauge (3/6-month zones), sign-off reserve meter, work timeline (contracts, payments, baby due date), 12-month cash curve, commitments bar, net worth trend with liquidity split, baby countdown, this month's in/out bars.

### Fixed (code review)
- Reserve counts the current month only for the days left, like the runway; editing a bill keeps its forecast setting; inline edits only for MYR items (foreign ones open their own page); skipped bills and yearly bills handled in "still to pay"; one-tap "Bills to confirm" back on Home; missing-FX contracts and accounts flagged on Home; net worth trend from the first month with data; shared stacked-bar component with screen-reader text; loan "Pay" uses the loan's paying account.

### Changed
- Sign-off reserve uses the same no-income projection as the runway (actual spending incl. planned costs), so the two can't disagree.


## [1.1.0] — 2026-11-29 — Personalisation (PERSONALIZATION.md, D1–D6)

### Added
- Home rebuilt as a command centre: work status (onboard / on leave / next contract), runway with cash available and monthly burn, sign-off reserve (3–6 months of burn + baby costs still to save), baby countdown, commitments with debt-service ratio, net worth split into cash / sellable / locked.
- Monthly burn = loan instalments + fixed bills + essential day-to-day.
- Forecast: "with no contract income" after 3 / 6 / 12 months; editable reserve months.
- Baby Fund cost plan (check-ups, delivery, confinement, equipment, first months); plan future costs (e.g. baby costs from May 2027) that reach the forecast without recording a transaction.
- Loans can be secured on a property: equity and loan-to-value on Wealth.
- Reports: spending by type, new Contracts report (12-month average income, days worked vs off), liquidity tiers and currency exposure, net worth vs spendable cash, debt ratios and principal/interest paid this year.
- EPF Akaun Fleksibel account type (accessible, not in runway). Data migration 003: five spending types, owner's categories, reserve settings.

### Fixed (code review)
- Mortgages can be unlinked from a property; goal form keeps the target field when not using a cost plan; sub-categories of a different type stay visible; migration keeps flags the user had edited on defaults; 12-month average divides by months recorded; spending by type uses each category's own type; days worked include the current contract and merge overlaps; budgets aren't dropped because of future plans; no hard-coded dates; cost plans can start with unknown (zero) amounts.

### Changed
- Emergency fund target sized on monthly burn, not essentials only. Savings rate on Home is 12-month. Crypto wallet type and BTC/ETH currencies hidden. Future-dated and one-off plans no longer count as current commitments.


## [0.9.0] — 2026-11-29

### Fixed
- Service worker install now bypasses the HTTP cache, so an update can't mix in stale copies of app files.

### Added
- Monthly commitments: one total of loan instalments, fixed bills, budgets and savings plans (top of Recurring, line on Home), each item linked to its source and never double-counted.


## [0.8.0] — 2026-11-29 — v1.0 release candidate

### Fixed (Phase 07 code review)
- Debt and allocation reports warn about (instead of hiding) amounts with no exchange rate.
- Net worth bridge ignores entries dated after today, so the market line isn't distorted.
- Charts stop observing resize once removed; one initial draw.
- Forecast baseline keeps bills from paused templates; goal allocation counts future-dated earmarks; release checks the goal/account exist; report tabs keep the income basis; period parameter validated; Home reuses one balance sheet; net worth line opens the net worth report.

### Added
- `tools/perf-check.js`: 10,000-transaction performance check.


## [0.7.0] — 2026-11-29 — Phase 07: dashboard & reports

### Added
- Reports: cashflow (cash or earned basis), spending by category (top 8 + Other), net worth history with a "what changed it" bridge that reconciles to the sen, asset allocation (validated 6-colour palette), debt payoff. Period presets, data tables and CSV export.
- Home: net worth with change since last month, emergency/baby fund progress.
- Charts: grouped columns, ranked bars, stacked allocation bar.
- Docs: USER_GUIDE, BACKUP_AND_RECOVERY, KNOWN_ISSUES.

### Security
- GitHub Actions: least-privilege per-job permissions (only deploy can publish).
- App refuses to run inside a frame.

## [0.6.0] — 2026-11-29 — Phase 06: goals

### Added
- Goals (emergency, baby, renovation, investment, general) as earmarks on account balances; auto-sized emergency fund; set aside / release / move-money-in-first; over-allocation warning and fix; free-to-set-aside; pace and required monthly.

### Fixed (code review)
- Phase 05: FX vs fee split on same-currency foreign receipts; rejected payments no longer earn the contract; write-offs at book rate; contract entries only change via the contract; write-offs excluded from day-to-day baseline; missing-FX contracts flagged.
- Phase 06: allocation validated before any transfer; pro-rata fix bounded; undo earned returns to the earlier status; trailing-3-month pace; conservative delay applies to overdue; runway month text.


## [0.5.0] — 2026-11-29 — Phase 05: offshore income & cashflow forecast

### Added
- Contracts: Expected → Confirmed → Earned → Received / Cancelled with history; gross/deductions/net; probability; overdue flags; partial payments; automatic booking of fees/short payments and FX differences (cleared at the book rate); write-off on cancel; undo steps.
- Receivable system account per currency; net worth shows "including owed to you" separately.
- Monthly summaries on cash basis by default (contract income when received); accrual basis available.
- 12-month forecast in three scenarios (base excludes expected contracts; conservative delays pay and uplifts spending; optimistic weights expected by likelihood), each month expandable to its source lines; editable assumptions.
- Runway: "If no new contract comes" from today with all obligations, plus essentials-only figure; shown on Home.
- First chart component (inline SVG, validated palette, crosshair tooltip, keyboard access).
- iOS Home Screen status-bar handling; loan progress "Instalment n of N".


## [0.4.0] — 2026-11-29 — Phase 04: assets, investments & liabilities

### Added
- Account types: brokerage and crypto (holdings), EPF, property, other assets (statement valuations), housing/car/personal loans and other debts.
- Net worth (Wealth page): assets vs liabilities by group, out-of-date value warnings, missing FX warnings.
- Monthly "Update values" screen for statements and prices.
- Investments: instruments, buy/sell trades with fees, weighted average cost, unrealised and realised P/L, dividends YTD; oversell guard.
- Loans: terms (rate, instalment, payment day, method), interest pre-fill (daily/monthly reducing, flat Rule of 78), payoff month and interest remaining; "Pay debt" splits principal and interest.
- Data migration 002 (account valuation modes). `tools/sync-sw.py` keeps the offline file list in sync.

### Fixed (code review)
- Holdings can never go negative: backdated sells and deleting/voiding a buy are checked across the whole trade history. Old statements entered after an opening value no longer double count. Loan account and terms are validated before saving; loan amounts use the currency’s decimals; flat-rate interest stops after the term; a loan can’t pay itself; all-interest payments still name the loan.


## [0.3.0] — 2026-11-29 — Phase 03: core financial management

### Added
- Core engine (pure, tested): integer money with banker's rounding, KL-time dates, FX lookup, double-entry posting builder, balances/register, monthly summary, duplicate detection, recurring schedules with month-end clamping, budget vs actual.
- Accounts: cash, bank, e-wallet, fixed deposit, brokerage cash, credit card; opening balances; archive; register with running balance; inline reconcile with adjustment.
- Transactions: expense, income, transfer (incl. cross-currency with FX difference), card payment, refund, split; edit, void, delete with undo; duplicate warning; idempotent saves.
- Recurring templates with due items to confirm or skip (never auto-posted).
- Monthly budgets inline, copy last month, 6-month average.
- Categories editor (parent, essential, fixed, archive) and FX rates screen.
- Home: available cash, month summary, due items, recent transactions, onboarding.

### Fixed (code review)
- Opening balance validated before an account is created; dates validated; categories limited to two levels; budget copy/average replaces instead of merging; unreadable or negative budgets refused; account class locked once used; upcoming recurring respects confirmed/skipped; register balance as of today; amounts keep their value when switching to a currency with different decimals; archived accounts never preselected.


### Added
- GitHub Pages deployment via Actions (tests gate the deploy; only app files are published). D13 decided.

## [0.2.0] — 2026-11-29 — Phase 02: foundation & data security

### Added
- App shell: hash router, responsive layout (sidebar ≥768px, bottom tab bar on mobile), light/dark themes.
- Encrypted IndexedDB storage: PBKDF2 (600k) → AES-KW wrapped AES-256-GCM data key; per-record AAD; non-extractable session key.
- First-run setup with passphrase + 32-character recovery key; unlock, recovery-key unlock with new passphrase, change passphrase, unlock throttling, idle auto-lock.
- Repository with in-memory decrypted cache, soft delete, audit log, change-since-backup counter.
- Data migrations after unlock (pure, all-or-nothing, loss check, automatic pre-migration snapshot). Migration 001 seeds settings, currencies and categories.
- Encrypted backup export / restore (gzip + AES-GCM, header bound as AAD, checksum + record counts), restore preview, pre-restore snapshot, local snapshot restore.
- Backup reminders, persistent-storage request, storage usage, wipe-device.
- Service worker precache for offline use with an update prompt; PWA manifest and icons.
- Test suite (35 tests) with `node --test` and fake-indexeddb.

### Changed
- SYSTEM_ARCHITECTURE: AAD is `store|id`; recovery key is 160-bit via HKDF; migrations split into structural (additive) and data (after unlock).

### Phase 01
- 2026-11-29 — Phase 01 draft specifications: PRD, SYSTEM_ARCHITECTURE, DATABASE_SCHEMA, ACCOUNTING_RULES, UI_SPECIFICATION, ACCEPTANCE_CRITERIA, TEST_PLAN.

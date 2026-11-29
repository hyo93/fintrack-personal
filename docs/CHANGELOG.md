# Changelog

## [Unreleased]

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

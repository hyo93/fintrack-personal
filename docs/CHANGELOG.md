# Changelog

## [Unreleased]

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

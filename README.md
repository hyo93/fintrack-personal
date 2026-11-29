# FinTrack Personal

Private, offline-first personal finance app (PWA): IndexedDB storage, Web Crypto encryption, no backend.

Built with Specification-Driven Development. Specs live in [`docs/`](docs/):

- [PRD](docs/PRD.md): requirements and open decisions (D1–D12)
- [System Architecture](docs/SYSTEM_ARCHITECTURE.md)
- [Database Schema](docs/DATABASE_SCHEMA.md)
- [Accounting Rules](docs/ACCOUNTING_RULES.md)
- [UI Specification](docs/UI_SPECIFICATION.md)
- [Acceptance Criteria](docs/ACCEPTANCE_CRITERIA.md)
- [Test Plan](docs/TEST_PLAN.md)
- [Changelog](docs/CHANGELOG.md)

**Status:** v1.2.0: personalised for the owner, Commitments tab, visual dashboard (docs/PERSONALIZATION.md). v1.0 owner checks still pending.

## Run locally

```bash
npm install     # dev dependency for tests only
npm test        # unit + integration tests
npm run serve   # then open http://127.0.0.1:8080
```

The app has no build step and no runtime dependencies.

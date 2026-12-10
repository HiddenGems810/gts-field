# GTS SOVEREIGN — FINALITY PROTOCOL
## Enterprise Release Engineering & Autonomous Acceptance

Effective December 10, 2026. Operates alongside [ENTERPRISE_100_PROTOCOL.md](./ENTERPRISE_100_PROTOCOL.md) as the authoritative release-engineering governance standard for GTS Field and GTS OS.

## 1. Enterprise Acceptance States

Distinguish acceptance states strictly — never conflate one with another:

1. **IMPLEMENTATION APPROVED:** Code-level requirements, type checking, unit/domain tests, build, and local isolated DB/browser suites passed.
2. **INTEGRATION APPROVED:** Native Supabase service integrations (real GoTrue JWT/auth, PostgREST RLS, Storage signed URLs, Realtime, cross-org denial) passed against an isolated non-production Supabase environment.
3. **OPERATIONALLY APPROVED:** Complete authenticated business workflows (`Customer -> Estimate -> Project -> Technician -> Field -> Evidence -> Submission -> Correction -> Approval -> Closeout -> Billing Review -> Invoice`) passed across separate role sessions with failure recovery.
4. **ENTERPRISE 100 RELEASE CANDIDATE:** Every mandatory engineering, security, financial concurrency, operational, and integration criterion has objective executed evidence.
5. **PRODUCTION AUTHORIZED:** Explicit owner authorization granted and production deployment prerequisites satisfied.

## 2. Adversarial Audit & Test Integrity Rules

- Every modification to a test suite after a failure must be audited to verify no security assertions were weakened, no expected failures register falsely, and compatibility fixtures do not grant privileges absent in native Supabase.
- Positive-path tests must exercise real production code and database boundaries.
- Negative-path tests must fail for the exact intended SQLSTATE / authorization / integrity reason.

## 3. Financial Concurrency & Transaction Guarantees

Verify under true parallel database connections (never sequential tests alone):
- Simultaneous invoice requests with identical `idempotency_key` (must serialize and replay cleanly without double-billing or unhandled `23505`).
- Simultaneous invoice requests with different `idempotency_key` exceeding remaining contract value (row-level locking must allow at most one and reject the other with `23514`).
- Simultaneous estimate-to-project conversion on the same estimate (must create exactly one project + work order and replay cleanly).
- Invalid monetary values (`<= 0`, overflow boundaries) and unauthorized modification of approved financial records.

## 4. Continuous Release Intelligence

Maintain a reproducible repository-level quality pipeline (`npm run verify:sovereign` + `.github/workflows/sovereign-ci.yml`) executing typecheck, unit tests, production build, SQL migration replay, DB security & concurrency tests, browser smoke tests, dependency vulnerability scan, and secret scan — emitting machine-readable `docs/verification-report.json` and human-readable `docs/GTS_SOVEREIGN_READINESS.md`.

## 5. Production Protection Boundary

All §06 safeguards from `ENTERPRISE_100_PROTOCOL.md` remain strictly enforced: never mutate remote production Supabase (`soyispnlyjaudagosvcv`), merge to `main`, change repo visibility/security settings, or activate live accounting/payroll without explicit owner authorization.

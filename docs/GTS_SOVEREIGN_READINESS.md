# GTS Sovereign Readiness Report & Execution Ledger

**Date:** December 10, 2026  
**Governing Standards:** [ENTERPRISE_100_PROTOCOL.md](./ENTERPRISE_100_PROTOCOL.md) · [FINALITY_PROTOCOL.md](./FINALITY_PROTOCOL.md)  
**Machine-Readable Verification Report:** [verification-report.json](./verification-report.json)  
**Implementation Branch:** `sovereign/vertical-slice` (branched from `origin/main` @ `693e2e7`)  
**Live Production Deployment:** `https://gts-field-one.vercel.app/` (`origin/main` @ `693e2e7`, verified read-only via browser)  
**Remote Supabase Project:** `soyispnlyjaudagosvcv` (inspected read-only via dashboard; untouched)  
**Accounting Authority:** QuickBooks remains the sole accounting authority (`gl_production_enabled = false`).

---

## 1. Enterprise Acceptance State (Finality Protocol §9)

| Acceptance State | Status | Objective Basis |
|---|---|---|
| **IMPLEMENTATION APPROVED** | **PASSED** | All **11 / 11** automated quality gates pass (`npm run verify:sovereign`, exit `0`), including 25 unit tests, 21 Chromium checks, secret scan, `npm audit`, 8-migration PG17 replay, non-superuser SQL red-team suite, and parallel-connection PG17 financial concurrency stress test. |
| **INTEGRATION APPROVED** | **PENDING PILOT SUPABASE** | Live read-only audit of `soyispnlyjaudagosvcv` and `https://gts-field-one.vercel.app/workspace` completed. Native Supabase GoTrue/PostgREST/Storage/Realtime execution of the 3 new additive migrations (`20261210152753`, `20261210153548`, `20261210180000`) requires either starting Docker Desktop (`com.docker.service`) locally or owner authorization for a pilot Supabase branch. |
| **OPERATIONALLY APPROVED** | **PARTIAL (FIELD LIVE / PIPELINE PENDING PILOT DB)** | Field execution (`693e2e7`) verified live (`Test Site 1048`: `GerQuia` submitted → `TagDesigns Admin` approved & closed → Closeout Summary, 3 photos, real names, and PDF export verified). Full 5-role browser lifecycle (`Admin`, `PM`, `Tech`, `Billing`, `Customer`) on `/workspace/pipeline` awaits pilot DB migration. |
| **ENTERPRISE 100 RELEASE CANDIDATE** | **PENDING INTEGRATION + 5-ROLE RUN** | Will advance automatically once pilot Supabase integration + 5-role authenticated browser run pass. |
| **PRODUCTION AUTHORIZED** | **AWAITING OWNER AUTHORIZATION (§06)** | Production DB, `main` merge, branch protection, and Custom SMTP remain protected. |

---

## 2. Adversarial Audit of Commit `113db89` & Test Integrity (§2)

- **Audit of `sovereign_vertical_slice.sql` modifications after initial failures:**
  1. Failure 1 (`ERROR: too few parameters specified for RAISE`): Fixed PL/pgSQL format-string literal `7%` → `7%%`. Zero assertions changed.
  2. Failure 2 (`Evidence metadata must refer to a successfully uploaded private object`): Triggered because `gts_field_private.require_uploaded_evidence()` genuinely enforced that a `storage.objects` row must exist before inserting `gts_field_evidence`. Fixed by inserting the two `storage.objects` rows under `SET LOCAL ROLE authenticated` (which simultaneously exercises the `gts_field_storage_upload` RLS policy `can_write_evidence_path`). Zero security assertions weakened.
  3. **Privilege Audit (`pg17-compat-fixture.sql`):** Fixture creates non-superuser `anon` and `authenticated` roles (`NOINHERIT`), enables RLS on `storage.objects`, and executes all test assertions after `SET LOCAL ROLE authenticated`. Fixture accurately reproduces RLS & grant enforcement, though it does **not** replace native GoTrue JWT signing or PostgREST HTTP header parsing (tracked under `INTEGRATION APPROVED`).
- **Real Concurrency Bug Found & Fixed During Finality Audit:**
  - In `20261210180000_sovereign_vertical_slice.sql`, `gts_os_release_milestone_invoice()` originally checked `idempotency_key` *before* acquiring `SELECT ... FOR UPDATE` on `gts_os_projects`, which would allow two simultaneous identical-key requests to race into a `23505 unique_violation`.
  - **Fix:** Moved the `FOR UPDATE` lock on `gts_os_projects` *before* the `idempotency_key` lookup.
  - **Proof:** `supabase/tests/concurrency-stress.mjs` spawned **5 simultaneous `psql` connections** at once against PG17:
    - 5 parallel estimate conversions → 1 created, 4 clean idempotent replays, 0 errors.
    - 5 parallel same-key invoice requests → 1 issued, 4 clean idempotent replays, 0 `23505` errors.
    - 5 parallel competing `$400` invoices against `$500` remaining cap → **1 succeeded, 4 blocked (`23514` over-billing)**, total invoiced capped at `90,000 <= 100,000` cents.
    - Zero/negative amounts and issued-invoice tampering (`idempotency_key` mutation) → **all blocked**.

---

## 3. Remote Supabase (`soyispnlyjaudagosvcv`) Read-Only Reconciliation (§6)

**Verified Live State (Read-Only Dashboard Inspection, Dec 10, 2026):**
- **Tables (`public`):** **33 tables** present — 9 `gts_field_*` tables (`gts_field_audit_events` [15], `gts_field_evidence` [3], `gts_field_invites` [1], `gts_field_members` [1], `gts_field_messages` [0], `gts_field_organizations` [0], `gts_field_records` [1], `gts_field_site_plans` [0], `gts_field_work_orders` [1]) + 24 `gts_os_*` tables (0 rows each).
- **Auth URL Configuration:** Site URL `https://gts-field-one.vercel.app`, Redirect URLs include `https://gts-field-one.vercel.app/**`, `http://localhost:3000/auth/callback`, `http://127.0.0.1:3000/auth/callback`.
- **Recorded Remote Migrations (`supabase_migrations.schema_migrations`):** **1 entry** (`20261210153628_fix_team_invite_policy`).
- **Drift Diagnosis:** The 4 foundational migrations (`20261021204248`, `20261021215137`, `20261021223125`, `20261203110000`) are already represented in the 33 live tables (applied outside the CLI migration ledger). The 3 newer additive migrations (`20261210152753_field_atomic_closeout.sql`, `20261210153548_field_insert_returning.sql`, `20261210180000_sovereign_vertical_slice.sql`) are **genuinely outstanding**.

### Safe, Reproducible Reconciliation Procedure (Owner-Authorized Only)
1. **Backup First:** Take a manual Supabase database backup / point-in-time snapshot of `soyispnlyjaudagosvcv` before any DDL.
2. **Baseline Ledger Repair (DO NOT replay foundational DDL):**
   ```bash
   supabase migration repair --status applied 20261021204248 20261021215137 20261021223125 20261203110000
   ```
3. **Apply Only the 3 Outstanding Additive Migrations:**
   ```bash
   supabase db push --dry-run   # Verify ONLY 20261210152753, 20261210153548, 20261210180000 are queued
   supabase db push
   ```
4. **Post-Migration Verification:** Run `supabase/verification/catalog.sql` (read-only) and verify `authenticated` can no longer directly `INSERT` into `gts_field_audit_events`.
5. **Rollback Strategy:** All 3 additive migrations add/replace functions and 1 trigger without altering or dropping existing tables or rows; rollback drops `trg_sync_field_approval_to_project` and the 3 `gts_os_*` RPCs with zero data loss.

---

## 4. Continuous Release Intelligence Pipeline (`npm run verify:sovereign`)

Automated via [scripts/verify-sovereign.mjs](../scripts/verify-sovereign.mjs) and [.github/workflows/sovereign-ci.yml](../.github/workflows/sovereign-ci.yml). Latest run (`docs/verification-report.json`, **`passed: true`**):

| # | Mandatory Gate | Exit Code | Result |
|---:|---|---:|---|
| 1 | Secret Pattern Scan (`120` tracked files) | `0` | **PASS** (0 secret patterns) |
| 2 | TypeScript Strict Check (`tsc --noEmit`) | `0` | **PASS** |
| 3 | Domain, Finance, Workflow & RBAC Unit Tests (`npm test`) | `0` | **PASS** (25 / 25) |
| 4 | Dependency Vulnerability Scan (`npm audit --audit-level=high`) | `0` | **PASS** (0 high/critical) |
| 5 | Next.js 16.5 Production Build (`npm run build`) | `0` | **PASS** (13 routes) |
| 6 | PG17 Compat Fixture | `0` | **PASS** |
| 7 | PG17 8-Migration Replay | `0` | **PASS** (8 / 8) |
| 8 | SQL Atomic Closeout Suite (`field_atomic_closeout.sql`) | `0` | **PASS** |
| 9 | SQL Vertical Slice & Red-Team Suite (`sovereign_vertical_slice.sql`, `ROLE authenticated`) | `0` | **PASS** |
| 10 | PG17 Parallel Financial Concurrency Stress Test (`concurrency-stress.mjs`) | `0` | **PASS** (5x parallel races) |
| 11 | Chromium Multi-Viewport Dual-Theme Smoke (`npm run test:browser`) | `0` | **PASS** (21 / 21) |
| 12 | Clean GitHub Actions CI (`GTS Sovereign Quality Gate`, Run `48610515698`, Ubuntu + PG17 + Chromium) | `0` | **PASS** (`1m41s`, all steps green) |
| 13 | Production-Order Migration Replay (`153628 -> 152753 -> 153548 -> 180000` on PG17) | `0` | **PASS** (zero ordering conflicts) |

**Executable Production Promotion Plan:** [PRODUCTION_PROMOTION_PLAN.md](./PRODUCTION_PROMOTION_PLAN.md)  
**5-Role Authenticated E2E Suite (ready for native Supabase):** [tests/sovereign-e2e-auth.mjs](../tests/sovereign-e2e-auth.mjs)

### Exact Remaining Blocker for `INTEGRATION APPROVED` (Native Supabase 5-Role Run)
- Local `com.docker.service` (Docker Desktop Service) is `Stopped` and requires Windows UAC administrator elevation to start (`Start-Service` is blocked in non-elevated shells). No separate free non-production GTS Supabase project exists under the local CLI org (`GA-Portfolio 2026` and `TheIssue` are unrelated projects; Supabase Preview Branches require Pro-plan billing).
- **Smallest Owner Action to Unblock Native Integration:** Either click **Start Docker Desktop** (accept UAC once) so `supabase start` + `node tests/sovereign-e2e-auth.mjs` can run 100% locally at zero cost, **or** authorize creating a free disposable Supabase test project and supply its URL + anon/service keys.

---

## 5. Consolidated Owner Release Authorization Request (§11)

To advance from **IMPLEMENTATION APPROVED** through **INTEGRATION / OPERATIONALLY APPROVED** to **PRODUCTION AUTHORIZED**, confirm the following in one decision:
1. **Pilot / Remote DB Reconciliation:** Authorize running `supabase migration repair` for the 4 baseline migrations and pushing the 3 additive migrations (`20261210152753`, `20261210153548`, `20261210180000`) to `soyispnlyjaudagosvcv` (after snapshot backup) — OR provisioning a Supabase Preview Branch for the 5-role native integration run first.
2. **Branch Promotion:** Authorize merging `sovereign/vertical-slice` into `main` to deploy `/workspace/pipeline` and `.github/workflows/sovereign-ci.yml`.
3. **Security & Email Governance:** Enable GitHub branch protection + secret scanning on `HiddenGems810/gts-field`, and configure Custom SMTP in Supabase (removing the 2-email/hr default SMTP limit).

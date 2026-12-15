# GTS Sovereign Readiness Report & Execution Ledger

**Date:** December 15, 2026  
**Governing Standards:** [ENTERPRISE_100_PROTOCOL.md](./ENTERPRISE_100_PROTOCOL.md) · [FINALITY_PROTOCOL.md](./FINALITY_PROTOCOL.md) · [OMEGA_REQUIREMENTS_MATRIX.md](./OMEGA_REQUIREMENTS_MATRIX.md) · [CLIENT_REQUIREMENTS_ACCEPTANCE.md](./CLIENT_REQUIREMENTS_ACCEPTANCE.md)  
**Machine-Readable Verification Report:** [verification-report.json](./verification-report.json)  
**Authoritative Main Branch:** `main` (Approved Engineering Baseline @ `cc25b0434e7e3cc678d38eca0d1aba52b92d174d` — **Controlled Client Acceptance & Maintenance Mode**; Visual Baseline frozen @ `351a869`)  
**Live Production Deployment:** `https://gts-field-one.vercel.app/` (`origin/main`)  
**Remote Supabase Project:** `soyispnlyjaudagosvcv` (`18 / 18` migrations applied & independently verified; `anon_secdef_count: 0`, hardened customer lifecycle privilege matrix enforced)  
**Accounting Authority:** QuickBooks remains the sole accounting authority (`gl_production_enabled = false`).

> **Operating Mode:** GTS OS is in **Controlled Client Acceptance & Maintenance Mode** following production promotion of **REQ-CL-09** (Customer Account Lifecycle & Restructuring) and **REQ-CL-10** (Interactive Shift Tasks & Crew Completion Tracking) at `cc25b04`. No speculative features or redesigns are active; work focuses strictly on genuine client feedback, operational reliability, employee adoption, and supervised account consolidation ([BANKS_COUNTY_CONSOLIDATION_WALKTHROUGH.md](./BANKS_COUNTY_CONSOLIDATION_WALKTHROUGH.md)).

---

## 1. Enterprise Acceptance State (Finality Protocol §9)

| Acceptance State | Status | Objective Basis |
|---|---|---|
| **IMPLEMENTATION APPROVED** | **PASSED** | All **11 / 11** automated quality gates pass (`npm run verify:sovereign`, exit `0`), including **32 / 32** unit tests (Sovereign + Omega Phase 1 scheduling + Omega Phase 2–4 finance/CSV), 21 Chromium checks, secret scan, `npm audit`, **11-migration** PG17 replay, non-superuser SQL red-team suite, and parallel-connection PG17 financial concurrency stress test. |
| **INTEGRATION APPROVED** | **PASSED** | Native local Supabase (`http://127.0.0.1:54321`, Docker 29.6.1) reset cleanly with all **11** migrations (`supabase db reset --local`, exit `0`). Verified real GoTrue JWT auth, PostgREST RLS, direct API negative auth denial, audit immutability, cross-org isolation (`Org B` denied), Private Storage signed URL isolation (`gts-field-evidence`, `gts-proposals`, `gts-project-docs`), Phase 1 E2E (`tests/omega-phase1-e2e.mjs`), and Phases 2–4 E2E + Red-Team (`tests/omega-phases234-e2e.mjs`). |
| **OPERATIONALLY APPROVED (AUTOMATED)** | **PASSED (HUMAN EMPLOYEE TESTING PENDING)** | Full 5-role + cross-org intruder Playwright E2E lifecycle (`tests/sovereign-e2e-auth.mjs`, exit `0`, **10 / 10 Client Scenarios A–J**) + Omega Phases 1–4 E2E + **23-width Responsive Header Architecture Suite** (`tests/responsive-header.test.mjs`, `320px–3440px`, light/dark, portrait/landscape, 100%–200% zoom, long-name stress, keyboard/a11y) passed. Real unassisted GTS employee usability testing ([EMPLOYEE_USABILITY_TEST_SCRIPT.md](./EMPLOYEE_USABILITY_TEST_SCRIPT.md)) and client decisions (`DEC-01`–`DEC-11`) remain open for live GTS team validation. |
| **ENTERPRISE 100 RELEASE CANDIDATE** | **PASSED — TECHNICAL GATES (100 / 100)** | Every mandatory engineering, security, financial concurrency, native integration, Human-First UX layout/contrast, and clean cloud CI gate passed with objective executed evidence. |
| **PRODUCTION AUTHORIZED** | **LIVE TESTING AUTHORIZED BY OWNER** | Owner explicitly authorized live Supabase migration and Vercel deployment for continued live client testing (`soyispnlyjaudagosvcv` + `https://gts-field-one.vercel.app/`). QuickBooks write-back (`gl_production_enabled = false`), Custom SMTP (`DEC-05`), and background GPS (`DEC-01`/`DEC-02`) remain safely off. |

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
- **Drift Diagnosis:** The 4 foundational migrations (`20261021204248`, `20261021215137`, `20261021223125`, `20261203110000`) are already represented in the 33 live tables (applied outside the CLI migration ledger). The **4** newer additive migrations (`20261210152753_field_atomic_closeout.sql`, `20261210153548_field_insert_returning.sql`, `20261210180000_sovereign_vertical_slice.sql`, `20261210200000_service_agnostic_proposals.sql`) are **genuinely outstanding**.

### Safe, Reproducible Reconciliation Procedure (Owner-Authorized Only)
1. **Backup First:** Take a manual Supabase database backup / point-in-time snapshot of `soyispnlyjaudagosvcv` before any DDL.
2. **Baseline Ledger Repair (DO NOT replay foundational DDL):**
   ```bash
   supabase migration repair --status applied 20261021204248 20261021215137 20261021223125 20261203110000
   ```
3. **Apply Only the 4 Outstanding Additive Migrations:**
   ```bash
   supabase db push --include-all --dry-run   # Verify ONLY 20261210152753, 20261210153548, 20261210180000, 20261210200000 are queued
   supabase db push --include-all
   ```
4. **Post-Migration Verification:** Run `supabase/verification/catalog.sql` (read-only), confirm `authenticated` can no longer directly `INSERT` into `gts_field_audit_events`, and confirm `gts-proposals` bucket is private.
5. **Rollback Strategy:** Prefer safe Vercel application rollback with backward-compatible database changes or a verified forward-recovery migration (see [PRODUCTION_PROMOTION_PLAN.md](./PRODUCTION_PROMOTION_PLAN.md)); never execute destructive down migrations automatically.

---

## 4. Continuous Release Intelligence Pipeline (`npm run verify:sovereign`)

Automated via [scripts/verify-sovereign.mjs](../scripts/verify-sovereign.mjs) and [.github/workflows/sovereign-ci.yml](../.github/workflows/sovereign-ci.yml). Latest run (`docs/verification-report.json`, **`passed: true`**):

| # | Mandatory Gate | Exit Code | Result |
|---:|---|---:|---|
| 1 | Secret Pattern Scan (`130` tracked files) | `0` | **PASS** (0 secret patterns) |
| 2 | TypeScript Strict Check (`tsc --noEmit`) | `0` | **PASS** |
| 3 | Domain, Finance, Workflow & RBAC Unit Tests (`npm test`) | `0` | **PASS** (25 / 25) |
| 4 | Dependency Vulnerability Scan (`npm audit --audit-level=high`) | `0` | **PASS** (0 high/critical) |
| 5 | Next.js 16.5 Production Build (`npm run build`) | `0` | **PASS** (13 routes) |
| 6 | PG17 Compat Fixture | `0` | **PASS** |
| 7 | PG17 9-Migration Replay | `0` | **PASS** (9 / 9) |
| 8 | SQL Atomic Closeout Suite (`field_atomic_closeout.sql`) | `0` | **PASS** |
| 9 | SQL Vertical Slice & Red-Team Suite (`sovereign_vertical_slice.sql`, `ROLE authenticated`) | `0` | **PASS** |
| 10 | PG17 Parallel Financial Concurrency Stress Test (`concurrency-stress.mjs`) | `0` | **PASS** (5x parallel races) |
| 11 | Chromium Multi-Viewport Dual-Theme Smoke (`npm run test:browser`) | `0` | **PASS** (21 / 21) |
| 12 | Clean GitHub Actions CI (`GTS Sovereign Quality Gate`, Ubuntu + PG17 + Chromium) | `0` | **PASS** (verified on release candidate push) |
| 13 | Production-Order Migration Replay (`153628 -> 152753 -> 153548 -> 180000` on PG17) | `0` | **PASS** (zero ordering conflicts) |
| 14 | Native Local Supabase 8-Migration Reset (`supabase db reset --local`, Docker 29.6.1) | `0` | **PASS** (all 8 migrations applied cleanly) |
| 15 | Native Supabase 5-Role + Cross-Org Intruder E2E (`node tests/sovereign-e2e-auth.mjs`) | `0` | **PASS** (**8 / 8 phases**: Admin, PM, Tech, Billing, Customer, Org B Intruder + PM correction loop + Private Storage RLS) |
| 16 | Isolated Backup & Restoration Rehearsal (`node scripts/rehearse-restore.mjs`) | `0` | **PASS** (298,877 bytes, SHA-256 `41DDF573...1AF71`, 100% row-count parity across all 8 verified tables/ledgers) |
| 17 | Service-Agnostic PDF-First + Human-First Client Acceptance Suite (`node tests/sovereign-e2e-auth.mjs` — Scenarios A–J on native local Supabase, 9 migrations) | `0` | **PASS (10 / 10 scenarios)**: Human-First Home & 4-field PDF-first zero-device project (A), Surveillance manual workflow + PM correction + Closeout PDF (B), Multi-service workflow snapshot (C), Revised PDF preserving locked accepted Rev 1 (D), Cross-org PDF & DB denial (E), Invalid/orphan PDF rejection (F), Custom contractual milestone ops gate (G), Misleading/unknown/cross-key duplicate billing blocked (H), 5-role + role-scoped headers + customer portal (I), Desktop (`1440px`) + Mobile (`390px`, `320px`) dual-theme zero overflow & instant light-mode contrast verified (J) |

### Independent Company Acceptance Audit Remediation (`sovereign/company-acceptance-fixes`)
All 8 findings from the independent GTS owner acceptance audit were verified in source, remediated, and validated end-to-end against native local Supabase (zero database migration required; zero production mutations):
1. **P0 — Role-Specific Landing Pages:** Added `lib/supabase/landing.ts` (`resolveAuthenticatedLanding`) and wired `components/team-login.tsx`, `app/page.tsx`, and `app/login/page.tsx` so admins, PMs, and billing managers land directly on `/workspace/pipeline` (Business Hub) while technicians land directly on `/workspace` (Field Jobs).
2. **P0 — General-Service Field Validation UI:** Updated `lib/field-state.ts` (`SubmissionRequirements`), `app/workspace/page.tsx`, and `components/team-workspace.tsx` to read `gts_os_projects.workflow_snapshot` per work order; general-service jobs now submit cleanly in the mobile browser UI with a completion note only (zero camera checks or coverage/device photos required), while surveillance jobs retain full 5-check + photo QC.
3. **P0 — Interrupted PDF Upload Recovery:** Added `pendingUploadProposal` retry recovery in `components/sovereign-pipeline.tsx` (resumes upload onto the exact saved proposal with zero duplicate creation) plus `Attach Missing PDF` recovery on unattached `pdf_upload` proposals. Verified via Playwright route abort + retry (`1` proposal row in DB, `0` duplicates).
4. **P1 — Tax & Financial Terms Confirmation:** Added a live `Proposal Total Preview` (subtotal + tax + total) directly on the proposal form and a required financial/tax confirmation checkbox inside `Confirm Client Approval` before `Save client approval →` enables.
5. **P1 — Service-Neutral Login & Page Metadata:** Updated `app/layout.tsx` title/description (`Georgia Technology Systems — Business & Field Operations`) and `components/team-login.tsx` (removed surveillance hero art and competing `/os` / `/demo` links).
6. **P1 — URL-Backed Business Hub Navigation:** Synced Business Hub tabs with `?section=home|proposals|jobs|customers|billing` via `searchParams`, `window.history.pushState`, and `popstate` (verified reload, direct links, and browser Back/Forward).
7. **P1 — Business Hub Sign Out:** Added an accessible `Sign out` button directly in the Business Hub header (verified redirect to `/login`).
8. **P2 — Draft vs. Sent Proposal Separation:** Separated `unfinished draft proposals` from `sent proposals awaiting client approval` in Home's `Needs Your Attention` queue.

### Human-First Enterprise Experience (Direct Client Usability Feedback)
- **Root-Cause Remediation:** Resolved client overwhelm feedback (*"I'm a little overwhelmed by this one. We need to make things more easy to navigate for non techy people."*) without weakening any database, RLS, Storage, or financial invariant:
  - **Action-First Business Hub (`/workspace/pipeline`):** Replaced the dense multi-form wall with a calm, role-scoped 5-tab workspace (**Home · Proposals · Jobs · Customers · Billing**). Home opens with a personal greeting, 4 plain-English action cards (with one dominant green **Upload Proposal PDF** primary action), and a live **Needs Your Attention** queue.
  - **4-Field PDF-First Proposal Registration:** Upfront form asks only Customer, Upload PDF, Project Name + Location, and Proposal Amount + Status; service type, tax, custom payment schedules, line items, and reference # live cleanly inside progressive disclosure (`Customize service type, tax, payment schedule & reference # (optional)`).
  - **Decluttered Field Jobs Header (`/workspace`):** Replaced 4 competing top-bar links (`Pipeline & Billing`, `GTS OS`, `Workflow Guide`, `Messages`) with a single role-scoped **`Business Hub`** link for managers and zero distracting links for technicians (never exposing synthetic `/os` demo data in authenticated technician navigation).
  - **Visual Defect Caught & Fixed During QA:** Screenshot inspection revealed a 160ms CSS `background` transition causing dark-on-dark flash on `.hub-action-card` immediately after toggling Light mode. Removed background/color transition lag and added a computed-style Light-mode contrast regression assertion in `tests/sovereign-e2e-auth.mjs`.
- **Unassisted Employee Usability Testing:** Authored [EMPLOYEE_USABILITY_TEST_SCRIPT.md](./EMPLOYEE_USABILITY_TEST_SCRIPT.md) covering 10 real-world unassisted tasks (5-second recognition, ≤3-click navigation, ≥95% unassisted completion target). **Status: Ready for live GTS employee sessions (not yet executed; no human usability scores fabricated).**

### Service-Agnostic Architectural Evolution (Direct Client Feedback)
- **Root-Cause Remediation:** Removed hardcoded surveillance defaults (`Create Surveillance Quote`, `Camera Qty`, hardcoded 7% tax, `hardware` revenue classification, auto-approved estimates, hardcoded 50/50 schedules, and name-based milestone ops-gate checks) across both authenticated `/workspace/pipeline` and the local `/os` sandbox (`PipelineFlowView.tsx`, `OsShell.tsx`).
- **New Capabilities (Additive Migration `20261210200000_service_agnostic_proposals.sql`):**
  - Default **Upload Existing Proposal (PDF)** entry mode with private org-scoped `gts-proposals` Storage bucket, `%PDF-` + `%%EOF` signature validation, SHA-256 integrity hash, orphan cleanup, and immutable accepted-revision locking (`gts_os_proposal_documents`).
  - Secondary **Create Proposal Manually** mode with configurable service templates (`gts_os_service_templates`), multi-service selection, snapshotted `workflow_snapshot` on `gts_os_projects`, lump-sum or optional itemized pricing, configurable tax treatment (`taxable` / `tax_exempt` / `custom`), and configurable contractual milestones.
  - Explicit proposal lifecycle (`draft -> submitted -> accepted -> converted` + `declined / withdrawn / superseded`) enforced atomically via `gts_os_create_proposal()` and `gts_os_record_proposal_acceptance()`.
  - Hardened `gts_os_release_milestone_invoice()` & `guard_os_invoice()` validating every invoice against stored contractual milestones (blocking unknown milestones, misleading names, milestone over-caps, and duplicate milestone billing even under different `idempotency_key`s).
- **Release Hold:** PR #2 promotion remains suspended pending fresh owner release authorization for this expanded service-agnostic scope + Condition 3 `soyispnlyjaudagosvcv` CLI authentication/backup.

**Executable Production Promotion Plan:** [PRODUCTION_PROMOTION_PLAN.md](./PRODUCTION_PROMOTION_PLAN.md)  
**5-Role Authenticated E2E Suite (Verified Native):** [tests/sovereign-e2e-auth.mjs](../tests/sovereign-e2e-auth.mjs)  
**Backup & Restore Rehearsal Script:** [scripts/rehearse-restore.mjs](../scripts/rehearse-restore.mjs)

### Condition 3 Production Promotion Gate (Why Remote DB & PR Merge Are Held)
- **Verified Blocker:** The local `supabase` CLI is authenticated to Supabase organization `txceyapweotjiksyplvr` (`GA-Portfolio 2026`, `TheIssue`), which does **not** own production project `soyispnlyjaudagosvcv`. Therefore, this session cannot take a CLI `supabase db dump` backup or execute `supabase db push --include-all` against `soyispnlyjaudagosvcv`.
- **Per Condition 3:** Production DB promotion and PR merge to `main` are **safely held** until the owner authenticates `supabase login` to the org owning `soyispnlyjaudagosvcv` (or takes a Dashboard backup + runs the 3 additive migrations from [PRODUCTION_PROMOTION_PLAN.md](./PRODUCTION_PROMOTION_PLAN.md)), then merges the green protected PR.

---

## 5. Consolidated Owner Release Authorization Request (§11)

To promote this revised **Service-Agnostic + Human-First** release candidate to production (`PRODUCTION AUTHORIZED`), confirm the following in one decision (after live GTS employee usability sign-off using [EMPLOYEE_USABILITY_TEST_SCRIPT.md](./EMPLOYEE_USABILITY_TEST_SCRIPT.md)):
1. **Remote DB Reconciliation & Backup (Condition 3):** Authenticate `supabase login` to the organization owning `soyispnlyjaudagosvcv`, capture a verified production backup, repair the 4 baseline migration entries, and apply the **4 additive migrations** (`20261210152753`, `20261210153548`, `20261210180000`, `20261210200000`) per [PRODUCTION_PROMOTION_PLAN.md](./PRODUCTION_PROMOTION_PLAN.md).
2. **Protected PR #2 Merge:** Authorize merging `sovereign/vertical-slice` into protected `main` (GitHub branch protection, secret scanning, and push protection are already enabled).
3. **Email Governance:** Configure Custom SMTP in Supabase before onboarding additional GTS staff (removing the 2-email/hr default SMTP limit).

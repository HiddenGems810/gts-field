# GTS Sovereign Readiness Report & Execution Ledger

**Date:** December 10, 2026  
**Implementation Branch:** `sovereign/vertical-slice` (branched from verified production commit `693e2e7`)  
**Production Deployment (Live):** `https://gts-field-one.vercel.app/` (`origin/main` @ `693e2e7`, Vercel deployment `gts-field-gg0rpiuha`)  
**Accounting Authority:** QuickBooks remains the sole accounting authority during initial pilot.

---

## Executive Decision

**REVISE / HOLD CONTROLLED EMPLOYEE PILOT PENDING PILOT DB MIGRATION & LIVE NEGATIVE-AUTH RUN.**

- **Why not Ship yet:** The authenticated end-to-end vertical slice (`Customer -> Estimate -> Atomic Project + Field Work Order -> Installation -> Evidence -> Review -> Closeout -> Billing Review -> Idempotent Invoice`) is now implemented in code and additive SQL on branch `sovereign/vertical-slice`, and all 25 unit tests, strict TypeScript check, and Next.js 16.5 production build pass cleanly. However, **remote Supabase (`soyispnlyjaudagosvcv`) has not been mutated** (per §3 safety mandate), its migration ledger still has zero entries, and live authenticated cross-role red-team tests against a pilot Postgres instance have not yet been executed against `20261210180000_sovereign_vertical_slice.sql`.
- **What is ready for owner authorization right now:** Applying the reconciled migrations to an isolated pilot Supabase branch/project, running `supabase/tests/field_atomic_closeout.sql` + `supabase/tests/sovereign_vertical_slice.sql`, and merging `sovereign/vertical-slice` to `main`.

---

## 1. Current System Architecture & Reality Classification

| Surface / Route | Status | Storage & Auth Reality |
|---|---|---|
| `/login`, `/auth/callback`, `/auth/set-password`, `/auth/accept-invite` | **Functional (Production)** | Supabase Auth password sign-in, private one-time invite links (zero-SMTP), PKCE & implicit recovery password setup. Magic Link removed (`ef3a11b`). |
| `/workspace` | **Functional (Production)** | Authenticated Supabase Field workspace: work orders, site plans, installation checks, create-only private photo uploads (`f730067`), submission, PM review/correction loop, real-name audit history, and branded PDF/JSON closeout (`693e2e7`). |
| `/workspace/pipeline` | **Implemented (Branch `sovereign/vertical-slice`)** | Server-gated (`admin`, `project_manager`, `billing_manager`; technicians blocked server-side). Real Supabase persistence for Customers, Estimates, Atomic Estimate→Project+WorkOrder conversion, and Operational-Gated Billing Review & Idempotent Invoice Release. |
| `/os`, `/`, `/demo`, `/demo/walkthrough` | **Simulated / Local Sandbox** | Browser IndexedDB (`gts-os-v1` + `gts-field-v2`) with synthetic data. Role switching is restricted strictly to sandbox demonstration. Missing costs & provisional margins explicitly disclosed (`15476a5`). |

---

## 2. Schema & Migration Reconciliation

- **Remote Production State (`soyispnlyjaudagosvcv`, read-only inspection):** 33 public tables with RLS enabled, 2 private Storage buckets (`gts-field-evidence` 12 MiB, `gts-field-site-plans` 25 MiB), 71 public RLS policies, 7 Storage policies, 39 application functions, **0 remote migration ledger entries**.
- **Repository Migrations (`supabase/migrations/`):**
  1. `20261021204248_gts_field_team_workflow.sql` — Core Field tables, triggers, RLS, evidence bucket.
  2. `20261021215137_add_job_scheduling_and_team_messaging.sql` — Scheduling & direct messaging.
  3. `20261021223125_site_plans.sql` — Site plan revisions, approval RPC, private bucket.
  4. `20261203110000_gts_os_foundation.sql` — 24 GTS OS tables, integer-cent constraints, `guard_os_invoice()`, GL CPA lock (`gl_production_enabled = false`).
  5. `20261210152753_field_atomic_closeout.sql` — Atomic closeout + work order completion.
  6. `20261210153548_field_insert_returning.sql` — Fixes `INSERT ... RETURNING` RLS visibility.
  7. `20261210153628_fix_team_invite_policy.sql` — Isolates duplicate pending invite check.
  8. `20261210180000_sovereign_vertical_slice.sql` *(New on branch)* — Narrowed `gts_field_audit_events` grants, Field→Project operational approval trigger, `gts_os_convert_estimate_to_project()`, `gts_os_release_milestone_invoice()`, and `gts_os_client_portal_snapshot()`.
- **Safe Reconciliation Plan:** Do **not** replay migrations onto production or reset the remote DB. First run `supabase/verification/catalog.sql` against a pilot clone, reconcile effective `authenticated` grants (especially narrowing direct writes on `gts_field_audit_events`), record baseline versions via `supabase migration repair --status applied`, then apply additive migrations `20261210152753` through `20261210180000` inside a single verified pilot deployment window.

---

## 3. Severity-Ranked Defect & Risk Register

| ID | Severity | Status | Description & Evidence |
|---|---|---|---|
| **SOV-01** | **P0** | **Remediated (Branch)** | No authenticated path from Customer & Estimate to Project, Field Work Order, and Billing Review. Fixed via `20261210180000_sovereign_vertical_slice.sql` + `/workspace/pipeline`. |
| **SOV-02** | **P0** | **Open (Needs Owner Auth)** | Remote Supabase `soyispnlyjaudagosvcv` has 0 migration ledger entries and broader `authenticated` grants than local baseline. Requires pilot reconciliation & owner approval. |
| **SOV-03** | **P1** | **Remediated (Prod)** | Technician `Begin installation record` failed under `STABLE` RLS snapshot (`c423ec4`); private evidence photo upload failed on `upsert: true` (`f730067`). Both fixed & live. |
| **SOV-04** | **P1** | **Remediated (Prod)** | Supabase default SMTP capped at 2 emails/hr caused Magic Link & password reset failures; Site URL pointed to `localhost`. Magic Link removed, password recovery callbacks fixed (`ef3a11b`); Custom SMTP or admin reset link generator recommended. |
| **SOV-05** | **P1** | **Open (Governance)** | GitHub repository is public with `main.protected=false` and secret scanning disabled. Enable branch protection + secret scanning before pilot. |
| **SOV-06** | **P2** | **Remediated (Prod)** | Closeout screen only offered raw JSON, hid verified work, and showed `"Team member"` in audit log. Fixed with branded PDF Closeout Report, full Closeout Summary, real names, and unlocked manager rail (`693e2e7`). |
| **SOV-07** | **P2** | **Remediated (Branch)** | Sandbox margin displayed profit when project costs were missing (`15476a5`). Now explicitly discloses missing costs & provisional margins. |

---

## 4. Verification Evidence (Actual Runs on `sovereign/vertical-slice`)

| Check | Command | Exit Code | Result |
|---|---|---|---|
| TypeScript Strict Check | `npm run typecheck` (`tsc --noEmit`) | `0` | **Passed** (0 errors) |
| Domain, Finance, Workflow & RBAC Unit Tests | `npm test` | `0` | **25 / 25 Passed** (0 failed, 0 skipped) |
| Production Build (Next.js 16.5.0 Turbopack) | `npm run build` | `0` | **Passed** (All 13 routes compiled, including dynamic `/workspace/pipeline`) |
| Closeout Report HTML & XSS Verification | `node --experimental-strip-types` inline check on `lib/closeout-report.ts` | `0` | **Passed** (Escapes `<script>`, renders 5/5 checks, names, signed photo URLs) |
| SQL Red-Team Suite (`supabase/tests/sovereign_vertical_slice.sql`) | Pending isolated Postgres execution | `N/A` | **Not yet executed in this session** (local Docker/Supabase stack not started; ready to run against pilot DB) |

---

## 5. Recovery & Rollback Procedures

- **Application Rollback:** Vercel maintains instant immutable rollback to previous production deployment (`693e2e7`). `sovereign/vertical-slice` is isolated from `main`.
- **Database Rollback (`20261210180000_sovereign_vertical_slice.sql`):** Strictly additive (1 trigger + 4 functions + narrowed audit grants). Rollback drops `trg_sync_field_approval_to_project`, `gts_field_private.sync_field_approval_to_project()`, `gts_os_convert_estimate_to_project()`, `gts_os_release_milestone_invoice()`, and `gts_os_client_portal_snapshot()` with zero table or data loss.

---

## 6. Executive Judgment Loop (Phase 2 Gate)

- **CTO:** Architecture preserves Next.js + Supabase cleanly with zero new dependencies. Authoritative DB RPCs enforce tenant isolation, role checks, integer-cent math, and idempotency at the Postgres boundary. **Condition:** Execute SQL red-team suite on pilot DB and enable GitHub branch protection.
- **Operations Director:** Manager workflow friction is resolved (direct rail navigation, quick-jump review actions, real names in activity history, client-ready PDF closeout report, and one-click Estimate→WorkOrder dispatch). **Condition:** Run 1 live technician + PM dry-run from Estimate through PDF Closeout on pilot DB.
- **Financial Controller:** Integer-cent arithmetic, deposit-before-completion support, operational-approval gate before final invoice, over-billing prevention, and idempotent invoice keys are enforced in Postgres; missing sandbox costs are explicitly disclosed. **Condition:** Retain QuickBooks as accounting authority and require CPA sign-off before enabling `gl_production_enabled`.
- **Client Acceptance Authority:** Ready for **controlled internal pilot** immediately after (1) pilot DB migration & SQL red-team pass, (2) Custom SMTP configured in Supabase, and (3) owner sign-off to merge `sovereign/vertical-slice` → `main`.

---

## 7. Next Highest-Priority Tasks (Execution Ledger)

1. Obtain owner authorization to run `supabase/verification/catalog.sql` and apply additive migrations (`20261210152753`, `20261210153548`, `20261210180000`) to an isolated pilot Supabase environment.
2. Execute `supabase/tests/field_atomic_closeout.sql` and `supabase/tests/sovereign_vertical_slice.sql` against that pilot Postgres instance and record outputs here.
3. Configure Custom SMTP (or add zero-SMTP admin password-reset link generator) in Supabase to eliminate the 2-email/hr default SMTP ceiling.
4. Enable GitHub branch protection and secret scanning on `HiddenGems810/gts-field`.
5. Run Playwright multi-viewport (320–1440px) + authenticated end-to-end smoke test against `/workspace/pipeline` and `/workspace`, then merge `sovereign/vertical-slice` to `main` upon owner approval.

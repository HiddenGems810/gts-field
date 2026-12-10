# GTS Sovereign — Executable Production Promotion & Recovery Plan

**Release Candidate Branch:** `sovereign/vertical-slice` (approved baseline `4641a375d50700a33af8485abb345d48f974a0f7` + corrected recovery & restoration rehearsal)  
**Production Target:** `main` → Vercel (`https://gts-field-one.vercel.app`) + Supabase (`soyispnlyjaudagosvcv`)  
**Previous Production Deployment (Preserved for Instant Rollback):** `693e2e7aac0ae7ebe8375be0a59df9ae0611455b` (`gts-field-gg0rpiuha`)  
**Accounting Authority:** QuickBooks (`gl_production_enabled = false`; never activated by this release).

---

## 1. Verified Production Schema State (`soyispnlyjaudagosvcv`)
Inspected read-only on December 10, 2026:
- **Public Tables:** 33 tables present (9 `gts_field_*`, 24 `gts_os_*`), RLS enabled on all 33.
- **Storage Buckets:** `gts-field-evidence` (private, 12 MiB, JPEG/PNG/WebP), `gts-field-site-plans` (private, 25 MiB, PDF/JPEG/PNG/WebP).
- **Auth URL Configuration:** Site URL `https://gts-field-one.vercel.app`; Redirect URLs include `https://gts-field-one.vercel.app/**`.
- **Recorded Remote Migrations:** 1 entry (`20261210153628_fix_team_invite_policy`).
- **Foundational Migrations Represented in Live Tables (unrecorded in ledger):**
  - `20261021204248_gts_field_team_workflow.sql`
  - `20261021215137_add_job_scheduling_and_team_messaging.sql`
  - `20261021223125_site_plans.sql`
  - `20261203110000_gts_os_foundation.sql`
- **Outstanding Additive Migrations (verified in post-`20261210153628` order on PG17 + native Docker Supabase):**
  1. `20261210152753_field_atomic_closeout.sql` — Adds `complete_work_order_at_closeout()`, `require_closed_record_for_completion()`, `gts_field_records_complete_work_order`, and `gts_field_work_orders_require_closed_record`.
  2. `20261210153548_field_insert_returning.sql` — Alters `gts_field_work_orders_read` and `gts_field_records_read` RLS policies to authorize `INSERT ... RETURNING` without self-referential snapshot misses.
  3. `20261210180000_sovereign_vertical_slice.sql` — Revokes direct `INSERT/UPDATE/DELETE/TRUNCATE` on `gts_field_audit_events` from `authenticated`, adds `trg_sync_field_approval_to_project` + `sync_field_approval_to_project()`, and adds `gts_os_convert_estimate_to_project()`, `gts_os_release_milestone_invoice()`, and `gts_os_client_portal_snapshot()`.
  4. `20261210200000_service_agnostic_proposals.sql` — Adds configurable `gts_os_service_templates`, private `gts-proposals` PDF bucket & `gts_os_proposal_documents` revision history (with accepted-revision immutability trigger), additive proposal/project columns (`service_categories`, `workflow_snapshot`, `revenue_classification`, `tax_treatment`), atomic `gts_os_create_proposal()`, `gts_os_register_proposal_document()`, `gts_os_record_proposal_acceptance()`, `gts_os_update_proposal_status()`, hardened contractual-milestone billing validation in `gts_os_release_milestone_invoice()` & `guard_os_invoice()`, and service-agnostic `guard_record()`.

---

## 2. Mandatory Pre-Promotion Backup & Recovery Prerequisites (Condition 3)
Do **not** execute Step 3 until **all** items below are completed and recorded:
1. **Verified Logical + Platform Backup of `soyispnlyjaudagosvcv`:**
   - Trigger a Supabase platform backup / PITR checkpoint in Dashboard (`soyispnlyjaudagosvcv` → Database → Backups) **AND** take a verified logical dump (`supabase db dump --linked -f backup-soyispnlyjaudagosvcv-YYYYMMDD.sql` or `pg_dump -Fc`) with recorded SHA-256 checksum.
2. **Auth & Private Storage Recovery Coverage:**
   - Note that a `public`-schema `pg_dump` does **not** automatically back up `auth.*` tables or S3 binary objects inside `gts-field-evidence` / `gts-field-site-plans`.
   - Confirm Supabase platform backup covers `auth.*` + `storage.objects` metadata, and mirror/export the 2 private Storage buckets before any destructive change (note: these 3 migrations perform **zero** table/column drops and **zero** Storage object mutations).
3. **Production Record Compatibility Preflight Query (Read-Only):**
   Run in Supabase SQL Editor before applying `20261210152753`:
   ```sql
   -- Confirm 0 active/cancelled work orders have a closed record, and 0 complete work orders lack a closed record:
   select count(*) as inconsistent_complete_orders
   from public.gts_field_work_orders w
   where w.status = 'complete'
     and not exists (select 1 from public.gts_field_records r where r.work_order_id = w.id and r.phase = 'closed');
   ```
   Expected result: `0`. Stop if `> 0`.

---

## 3. Exact Ordered Promotion Commands (Owner-Authorized Only)

### Step A — Reconcile Migration Ledger & Apply 3 Additive Migrations
```bash
# 1. Authenticate CLI to the Supabase organization owning soyispnlyjaudagosvcv
supabase login
supabase link --project-ref soyispnlyjaudagosvcv

# 2. Record the 4 foundational migrations already present in live tables (NEVER run supabase db reset!)
supabase migration repair --status applied 20261021204248 20261021215137 20261021223125 20261203110000

# 3. Dry-run — verify ONLY 20261210152753, 20261210153548, 20261210180000, and 20261210200000 are queued
supabase db push --include-all --dry-run

# 4. Apply the 4 additive migrations
supabase db push --include-all
```

### Step B — Merge Protected PR & Deploy Application
1. Confirm GitHub Actions `GTS Sovereign Quality Gate` is green on the Pull Request (`sovereign/vertical-slice` → `main`).
2. Merge via the approved Pull Request on GitHub (do not direct-push to `main`).
3. Confirm Vercel production deployment on `https://gts-field-one.vercel.app` matches the merge commit SHA.

---

## 4. Complete Recovery, Rollback & Forward-Recovery Plan (Condition 2)

**Explicit Rollback / Forward-Recovery Triggers:**
- Trigger immediate application rollback if any of the following occur post-deploy:
  1. Authenticated `/login`, `/workspace`, or `/workspace/pipeline` returns 5xx errors or breaks existing technician/PM workflows.
  2. Unauthorized role access or cross-organization data visibility is observed.
  3. Closeout or invoice release fails with unexpected database constraint/RLS errors.

**Recovery Strategy (No Destructive Down-Migrations):**
1. **Primary Recovery — Safe Application Rollback (< 30 seconds):**
   - Immediately roll back Vercel production to preserved commit `693e2e7` (`vercel rollback` or Vercel Dashboard).
   - All 3 database migrations are **backward-compatible** with `693e2e7`: existing Field workflows continue operating cleanly against `20261210152753`, `20261210153548`, and `20261210180000`, and **all records created after deployment remain intact** (no table drops, no data loss from down-migrations, and `supabase_migrations.schema_migrations` stays consistent).
2. **Database Defect Recovery — Forward-Recovery Migration (Preferred):**
   - Author a new timestamped forward migration (e.g., `20261210190000_hotfix_*.sql`) rather than manually deleting rows from `supabase_migrations.schema_migrations`.
   - Exact object-level inventory across all 3 migrations (for forward-fix reference):
     - **`20261210152753` (Atomic Closeout & Completion Guard):**
       - Triggers: `gts_field_records_complete_work_order` on `public.gts_field_records`, `gts_field_work_orders_require_closed_record` on `public.gts_field_work_orders`.
       - Functions: `gts_field_private.complete_work_order_at_closeout()`, `gts_field_private.require_closed_record_for_completion()`.
     - **`20261210153548` (Insert-Returning RLS Policies):**
       - Policies altered: `gts_field_work_orders_read` (prior definition: `using ((select gts_field_private.can_view_work_order(id)))`), `gts_field_records_read` (prior definition: `using ((select gts_field_private.can_change_field_record(id)))`).
     - **`20261210180000` (Vertical Slice RPCs, Approval Bridge & Audit Hardening):**
       - Privileges: `revoke insert, update, delete, truncate on public.gts_field_audit_events from public, anon, authenticated; grant select on public.gts_field_audit_events to authenticated;` (keep narrowed unless a verified legacy caller requires write access).
       - Trigger & Function: `trg_sync_field_approval_to_project` / `gts_field_private.sync_field_approval_to_project()`.
       - RPCs: `public.gts_os_convert_estimate_to_project(...)`, `public.gts_os_release_milestone_invoice(...)`, `public.gts_os_client_portal_snapshot(...)`.
3. **Catastrophic Recovery — Full Point-in-Time Restore:**
   - Restore from the pre-promotion Supabase platform backup / PITR checkpoint (recovering `public.*`, `auth.*`, and `storage.objects` metadata together) and verify row-count parity. Do not claim zero data loss for transactions committed between the backup timestamp and a point-in-time restore unless WAL PITR is active on the project plan.

---

## 5. Post-Deployment Acceptance Smoke Checklist
1. Confirm `/workspace` and `/workspace/pipeline` redirect signed-out visitors to `/login`.
2. Sign in as Technician → confirm `/workspace/pipeline` displays `"Commercial pipeline is restricted."` and existing work orders load normally on `/workspace`.
3. Sign in as Admin → create a clearly labeled synthetic smoke record (`[SMOKE]`) on `/workspace/pipeline`, verify Customer → Estimate → Atomic Conversion → Deposit allowed / Final locked pre-PM approval → PM approval → Final unlocked, then confirm `gl_production_enabled = false`.
4. Verify zero unexpected errors in Vercel Runtime Logs and Supabase Postgres/Auth Logs.

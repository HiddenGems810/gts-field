# GTS Sovereign — Executable Production Promotion Plan

**Release Candidate Branch:** `sovereign/vertical-slice`  
**Production Target:** `main` → Vercel (`https://gts-field-one.vercel.app`) + Supabase (`soyispnlyjaudagosvcv`)  
**Status:** Ready for owner authorization after controlled pilot sign-off. **Do not execute against production without explicit owner authorization.**

---

## 1. Verified Production Schema State (`soyispnlyjaudagosvcv`)
Inspected read-only on December 10, 2026:
- **Public Tables:** 33 tables present (9 `gts_field_*`, 24 `gts_os_*`), RLS enabled on all 33.
- **Storage Buckets:** `gts-field-evidence` (private, 12 MiB, JPEG/PNG/WebP), `gts-field-site-plans` (private, 25 MiB, PDF/JPEG/PNG/WebP).
- **Auth URL Configuration:** Site URL `https://gts-field-one.vercel.app`; Redirect URLs include `https://gts-field-one.vercel.app/**`.
- **Migration History Table:** Contains 1 entry: `20261210153628_fix_team_invite_policy`.
- **Already Represented in Live Tables (unrecorded in ledger):**
  - `20261021204248_gts_field_team_workflow.sql`
  - `20261021215137_add_job_scheduling_and_team_messaging.sql`
  - `20261021223125_site_plans.sql`
  - `20261203110000_gts_os_foundation.sql`
- **Genuinely Outstanding Additive Migrations (verified in exact post-`20261210153628` order on PG17):**
  1. `20261210152753_field_atomic_closeout.sql`
  2. `20261210153548_field_insert_returning.sql`
  3. `20261210180000_sovereign_vertical_slice.sql`

---

## 2. Pre-Promotion Prerequisites
1. **Supabase Backup:** Trigger a manual database backup / PITR checkpoint in Supabase Dashboard (`soyispnlyjaudagosvcv` → Database → Backups) and confirm completion timestamp.
2. **Custom SMTP:** Configure Resend/Postmark/SendGrid under Supabase → Project Settings → Authentication → SMTP Settings (removes the 2-email/hr default SMTP cap).
3. **GitHub Governance:** Enable branch protection on `main` (require `GTS Sovereign Quality Gate` CI pass) and enable GitHub Secret Scanning.

---

## 3. Exact Ordered Promotion Commands (Owner-Authorized)

### Step A — Reconcile Migration Ledger & Apply 3 Additive Migrations
```bash
# 1. Link CLI to production project (requires authenticated org account)
supabase link --project-ref soyispnlyjaudagosvcv

# 2. Record the 4 foundational migrations ALREADY present in the 33 live tables (DO NOT replay their DDL)
supabase migration repair --status applied 20261021204248 20261021215137 20261021223125 20261203110000

# 3. Dry-run to confirm ONLY the 3 outstanding additive migrations are queued
# (--include-all is required because 152753 & 153548 predate already-applied 153628)
supabase db push --include-all --dry-run

# 4. Apply the 3 additive migrations
supabase db push --include-all
```

### Step B — Promote Application Code
```bash
git checkout main
git pull --ff-only origin main
git merge --no-ff sovereign/vertical-slice -m "Release GTS Sovereign vertical slice & continuous release intelligence"
git push origin main
```
Vercel will automatically build and promote `https://gts-field-one.vercel.app`.

---

## 4. Post-Deployment Smoke & Acceptance Checks
1. **Auth & Role Boundary:** Signed-out visit to `/workspace` and `/workspace/pipeline` redirects to `/login`. Technician login visiting `/workspace/pipeline` receives `"Commercial pipeline is restricted."`.
2. **Catalog & Grant Check:** Run `supabase/verification/catalog.sql` read-only and verify `authenticated` has `SELECT` only (zero `INSERT/UPDATE/DELETE`) on `gts_field_audit_events`.
3. **End-to-End Smoke:** Admin creates synthetic test customer/estimate on `/workspace/pipeline`, converts to Project + Work Order, verifies deposit allowed & final locked before PM approval, then verifies final unlocks after PM approval.
4. **Financial Authority Check:** Confirm `gts_os_org_settings.gl_production_enabled = false` (QuickBooks remains accounting authority).

---

## 5. Rollback & Forward-Recovery Procedure
- **App Rollback (< 30s):** Promote previous Vercel deployment (`693e2e7`) via `vercel rollback` or Vercel Dashboard.
- **Database Rollback (zero data loss):** All 3 additive migrations add/replace functions and 1 trigger without dropping or mutating table data:
  ```sql
  drop trigger if exists trg_sync_field_approval_to_project on public.gts_field_records;
  drop function if exists gts_field_private.sync_field_approval_to_project();
  drop function if exists public.gts_os_convert_estimate_to_project(uuid, uuid, text, uuid, date);
  drop function if exists public.gts_os_release_milestone_invoice(uuid, uuid, text, text, text, integer, date);
  drop function if exists public.gts_os_client_portal_snapshot(uuid, uuid);
  ```
- **Forward Recovery:** If a migration fails mid-apply, Supabase wraps each migration file in a transaction; fix forward in a new timestamped migration file rather than resetting production.

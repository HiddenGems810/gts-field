# GTS Field V2 — Backend Integration & Migration Architecture

## 1. Current Boundary & Supabase Inspection Findings

Per `AGENTS.md` and the V2 engineering contract, GTS Field operates in two strictly separated modes:

1. **Local Prototype Mode (`/`, `/demo`, `/demo/walkthrough`)**
   - Uses synthetic work orders, simulated role switching (`technician` / `project_manager`), browser-local IndexedDB (`gts-field-v2`), and a strictly scoped offline shell Service Worker (`public/sw.js`).
   - Zero network calls to Supabase, zero external uploads, and explicit `NOT PRODUCTION` / `SYNTHETIC DEMO` disclosures on all records and closeout exports.
2. **Authenticated Team Workspace Mode (`/login`, `/auth/callback`, `/workspace`)**
   - Backed by `@supabase/ssr` + `@supabase/supabase-js` with invite-only OTP auth (`shouldCreateUser: false`), PostgreSQL RLS, private Storage buckets (`gts-field-evidence`, `gts-field-site-plans`), and append-only audit triggers.
   - **Live Project Inspection (`soyispnlyjaudagosvcv` — `GTS Field | TAGDesigns`)**:
     - Status: Running & Healthy (`us-east-1`), **uninitialized** (`0` tables, `0` storage buckets, `0` applied migrations).
     - No remote schema changes were pushed during V2 development; explicit authorization is required prior to running `supabase db push` or provisioning the initial administrator via `supabase/bootstrap-admin.sql`.

---

## 2. Existing Repository Migration Baseline

The repository already contains three foundational SQL migrations in `supabase/migrations/`:

1. `20261021204248_gts_field_team_workflow.sql`:
   - `gts_field_organizations`, `gts_field_members`, `gts_field_invites`, `gts_field_work_orders`, `gts_field_records`, `gts_field_evidence`, `gts_field_audit_events`.
   - Security-definer access helpers in private schema `gts_field_private` (`is_member`, `has_role`, `can_view_work_order`, `can_change_field_record`, `can_edit_evidence`, `guard_record`, `require_uploaded_evidence`).
   - Private bucket `gts-field-evidence` (`12 MB` max, JPEG/PNG/WebP only).
2. `20261021215137_add_job_scheduling_and_team_messaging.sql`:
   - `scheduled_for` scheduling support and private 1:1 `gts_field_messages` with RLS & Realtime.
3. `20261021223125_site_plans.sql`:
   - Versioned `gts_field_site_plans` (`pending` -> `approved` -> `superseded`), `site_plan_required` gate, atomic `gts_field_approve_site_plan` RPC, and private bucket `gts-field-site-plans` (`25 MB` max).

---

## 3. Recommended V2 Backend Schema Extensions (Pre-Pilot Migration Plan)

To bring the remote PostgreSQL schema to parity with the V2 field operations domain model without breaking existing migrations, apply an additive V2 migration after explicit pilot approval:

### 3.1 `gts_field_devices` (Device-Level Commissioning)
- **Columns**: `id uuid pk`, `organization_id uuid not null`, `work_order_id uuid not null`, `code text`, `name text`, `category text check (category in ('camera','nvr','switch'))`, `model text`, `zone text`, `mount_type text`, `ip_or_channel text`, `cable_label text`, `verified boolean default false`, `verified_by uuid`, `verified_at timestamptz`, `note text`, `plan_x numeric`, `plan_y numeric`, `fov_angle numeric`.
- **RLS & Triggers**: Readable by `can_view_work_order(work_order_id)`; `verified` / `note` writable only by the assigned technician while `gts_field_records.phase in ('work', 'changes-requested')`; schedule edits restricted to `project_manager` / `admin`.

### 3.2 `gts_field_review_decisions` (Non-Destructive Correction & Revision History)
- **Problem in V1**: `gts_field_records.manager_note` stores only a single string, overwriting prior correction notes when a second correction or approval occurs.
- **V2 Table**: `id uuid pk`, `organization_id uuid not null`, `field_record_id uuid not null`, `round integer not null`, `action text check (action in ('submitted','correction_requested','approved','closed'))`, `actor_user_id uuid not null`, `note text`, `target_device_ids uuid[] default '{}'`, `target_check_ids text[] default '{}'`, `resolved_at timestamptz`, `snapshot_summary jsonb not null`, `created_at timestamptz not null default now()`.
- **Immutability**: Append-only via database trigger (`BEFORE UPDATE OR DELETE` raises exception except setting `resolved_at` during technician resubmission).

### 3.3 `gts_field_evidence` Integrity Columns
- Add `device_id uuid references public.gts_field_devices(id)`, `width integer`, `height integer`, `sha256 text check (sha256 ~ '^[a-f0-9]{64}$')`.
- Enforce unique `(field_record_id, sha256)` to prevent duplicate uploads server-side as well as client-side.

### 3.4 `gts_field_work_orders` Metadata
- Add `priority text not null default 'routine' check (priority in ('routine','priority','critical'))`, `client_label text not null default ''`, `context_instructions text not null default ''`, `floor_plan jsonb`.

---

## 4. Production Security & Operational Integration Boundaries

| Capability | Prototype Implementation | Production Target Boundary |
|---|---|---|
| **Authentication** | Local simulated role switch (`Tech` / `PM`) | Supabase Auth OTP / SSO with `enable_signup = false`, strict redirect allow-list, and MFA for `project_manager` / `admin`. |
| **Authorization (RBAC)** | Pure TypeScript transition role checks | Enforced at DB layer via `gts_field_private.guard_record()` triggers & RLS policies using `auth.uid()` + `gts_field_members.role`. |
| **Organization Isolation** | Single local browser IndexedDB (`gts-field-v2`) | Row-level `organization_id` tenant scoping across every table and Storage path (`{org_id}/{record_id}/{file}`). |
| **Evidence Storage** | Local IndexedDB `blobs` store + magic-byte/decode check | Private Supabase Storage bucket with 1-hour signed URLs, server-side MIME/byte verification, and client SHA-256 pre-flight. |
| **Offline & Sync** | IndexedDB v2 + scoped SW shell + BroadcastChannel | IndexedDB v2 outbox queue synced via optimistic concurrency (`version = base_version` check) + explicit conflict resolution UI. |
| **Audit Trail** | In-record `reviewHistory` + closeout integrity digest | Append-only `gts_field_audit_events` + `gts_field_review_decisions` with immutable `closeout_snapshot` JSONB. |
| **Notifications** | Local UI status + simulated thread | Supabase Realtime channels + transactional email / Web Push (VAPID keys stored server-side only). |
| **Backup & Recovery** | JSON workspace export + IndexedDB v1->v2 migration | Automated daily Supabase PITR backups + scheduled closeout PDF/JSON archival to cold object storage. |

---

## 5. Pilot Activation Checklist (Requires Explicit Owner Authorization)

1. Verify Supabase Auth settings on `soyispnlyjaudagosvcv`: disable public sign-ups (`enable_signup = false`) and lock redirect URLs to exact production/staging domains.
2. Review and apply migrations (`supabase db push`) to a staging/pilot project first, then verify RLS & Storage bucket policies.
3. Provision the initial admin in Supabase Auth and execute `supabase/bootstrap-admin.sql`.
4. Confirm `.env.local` / Vercel environment variables contain only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (never expose service-role secrets to `NEXT_PUBLIC_*`).

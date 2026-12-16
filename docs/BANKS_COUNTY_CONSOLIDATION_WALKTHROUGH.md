# Supervised Banks County Consolidation Walkthrough & Recovery Prerequisites

**Purpose:** Step-by-step operational runbook for Georgia Technology Systems administrators to safely consolidate the live **Banks County Middle School** standalone account underneath **Banks County Board of Education** as a physical site location without losing the converted proposal, PDF, linked project, or audit trail.

> **Production Safety Boundary:** No real Banks County records have been modified. Do not execute this consolidation in production until the GTS owner explicitly authorizes the target master account, physical street address, and legal billing entity mapping.

---

## 1. Verified Pre-Consolidation Production Snapshot (Read-Only)

Captured from live Supabase `soyispnlyjaudagosvcv` (19/19 migrations):

| Record | Live Account ID | Status | Classification | Physical Locations | Proposals | Projects | Invoices |
|---|---|---|---|---:|---:|---:|---:|
| **Banks County Middle School** (Source) | `c53d4e58-7ed9-40cd-b8e3-a84938ef8b59` | `active` | `uncategorized` | `0` | `1` (converted, `$69,472.00` + locked PDF) | `1` (linked to proposal) | `0` |
| **Banks County Board of Education** (Master) | `d8b2efbd-f206-46c4-a767-ee6a79bc0cfa` | `active` | `uncategorized` | `3` (Elementary, High, Primary) | `0` | `0` | `0` |

---

## 2. Recovery Prerequisites (Complete Before Executing)

1. **Take a Verified Supabase Backup:** Capture a manual backup / verify PITR checkpoint on `soyispnlyjaudagosvcv` and record the exact UTC timestamp.
2. **Confirm Admin Authorization:** Sign in as an authorized `admin` or `executive` account (`project_manager`, `billing_manager`, and `technician` roles are blocked by DB privileges and RPC role checks).
3. **Confirm Legal Billing Entity:**
   - **Same legal billing entity (Recommended for Banks County School District):** Check **"Same legal billing entity — also move accepted proposal(s) under the destination master account"** so the converted `$69,472.00` proposal and its linked project move together under **Banks County Board of Education** and link to the new **Banks County Middle School** physical location.
   - **Distinct legal entity:** Leave that checkbox **unchecked**. Migration #20 guarantees that retained accepted/converted proposals and linked projects on the source legal entity will **never** acquire a destination customer's `primary_location_id` or `location_ids` entry.
4. **Verify Physical Street Address:** Confirm the exact physical street address of **Banks County Middle School** (e.g., `712 Thompson St, Homer, GA 30547`) separately from any district billing/PO Box address.

---

## 3. Supervised Execution Steps (Live UI)

1. Navigate to **Customers** (`/workspace/pipeline?section=customers`).
2. Click **Open Profile →** on **Banks County Middle School**.
3. Click **Merge into Master** in the top-right action bar (or if clicking **Delete Unused**, click the primary **Consolidate into Master Account →** button).
4. **1. Destination Master Customer Account:** Select **Banks County Board of Education (REGIONAL)**.
5. **Convert to Physical Location (Auto-Checked because Source has `0` locations):**
   - **Physical Site Name:** `Banks County Middle School`
   - **Site Code (Optional):** e.g., `BC-MS`
   - **Physical Site Street Address (Required):** Enter the verified street address (`712 Thompson St`), City (`Homer`), State (`GA`), Postal Code (`30547`).
6. **Contractual & Legal Billing Protection:**
   - Review the counts (`1` accepted/converted proposal, `1` project, `0` invoices).
   - Check **"Same legal billing entity — also move 1 accepted proposal(s) under the destination master account"** (once confirmed by owner).
7. Check **"I confirm this account restructuring and understand the source account will be archived as Merged"** and click **Consolidate Account**.
8. *(Optional — REQ-CL-11)* Click **Edit Customer** on **Banks County Board of Education** (or use **Bulk Classify** in Customers) and set **Business Classification** to **End User**.

---

## 4. Post-Consolidation Verification Checklist

1. **Active Directory (`Customers → Active`):** Only **Banks County Board of Education** appears; **Banks County Middle School** no longer appears in active customer dropdowns.
2. **Traceable History (`Customers → Merged`):** **Banks County Middle School** is preserved as `MERGED` with a direct link to **Banks County Board of Education**.
3. **Locations (`Board of Education → Locations`):** All **4** physical locations appear (`Elementary`, `High`, `Primary`, and `Middle School`).
4. **Proposal, PDF & Project Preservation:** Filter **Board of Education** by **Banks County Middle School** → confirm the original `$69,472.00` converted proposal, locked PDF (`View PDF`), and linked project appear intact with exact pre-consolidation IDs and values.
5. **Financial Reconciliation (`Overview` tab):** Confirm `Contract Value = $69,472.00`, `Invoiced = $0.00`, `AR Balance = $0.00` (zero double-counting).
6. **Client Portal Check:** If any portal user existed on the source account, permissions were **not** silently transferred; re-authorize explicitly if needed.

---

## 5. Targeted Customer Restructuring Recovery Procedure (Without Full DB Restore)

Because source accounts are **never deleted** and every consolidation writes an authoritative record to `public.gts_os_customer_restructures` (with `source_customer_id`, `destination_customer_id`, `summary->>'converted_location_id'`, and timestamp), an accidental or misconfigured single-account consolidation can be reversed surgically without rolling back unrelated production work:

1. **Locate the Restructure Audit Record (Read-Only):**
   ```sql
   select id, created_at, source_customer_id, destination_customer_id, status, summary
   from public.gts_os_customer_restructures
   where source_customer_id = '<source_customer_id>'
   order by created_at desc
   limit 5;
   ```
2. **Capture Pre-Recovery Snapshot:** Export the affected rows (`gts_os_customers`, `gts_os_customer_locations`, `gts_os_estimates`, `gts_os_projects`, `gts_os_service_requests`) for the specific `source_customer_id` and `converted_location_id` before executing recovery.
3. **Execute Targeted Forward-Recovery Transaction (Admin / DBA Reviewed):**
   ```sql
   begin;
     -- 1) Restore source customer to active (table owner / migration role; never weakens authenticated privileges)
     update public.gts_os_customers
     set status = 'active',
         merged_into_customer_id = null,
         merged_at = null,
         merged_by = null,
         archived_at = null,
         archived_by = null,
         archive_reason = '',
         updated_at = now(),
         version = version + 1
     where id = '<source_customer_id>';

     -- 2) Reassign moved proposals, projects, and service calls linked to the converted_location_id back to source
     update public.gts_os_estimates
     set customer_id = '<source_customer_id>',
         primary_location_id = null,
         location_ids = array_remove(coalesce(location_ids, '{}'::uuid[]), '<converted_location_id>'::uuid)
     where customer_id = '<destination_customer_id>'
       and primary_location_id = '<converted_location_id>'::uuid;

     update public.gts_os_projects
     set customer_id = '<source_customer_id>',
         primary_location_id = null,
         location_ids = array_remove(coalesce(location_ids, '{}'::uuid[]), '<converted_location_id>'::uuid)
     where customer_id = '<destination_customer_id>'
       and primary_location_id = '<converted_location_id>'::uuid;

     update public.gts_os_service_requests
     set customer_id = '<source_customer_id>',
         location_id = null
     where customer_id = '<destination_customer_id>'
       and location_id = '<converted_location_id>'::uuid;

     -- 3) Deactivate the temporary converted location row (preserving audit history, no hard delete)
     update public.gts_os_customer_locations
     set active = false,
         site_notes = trim(coalesce(site_notes, '') || ' [Reversed via targeted restructure recovery]')
     where id = '<converted_location_id>'::uuid;

     -- 4) Record an explicit recovery audit event
     insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, action, details)
     select organization_id, 'customer', id, 'customer_merge_reversed',
            jsonb_build_object('restructure_id', '<restructure_id>', 'converted_location_id', '<converted_location_id>')
     from public.gts_os_customers
     where id = '<source_customer_id>';
   commit;
   ```
4. **Post-Recovery Reconciliation:** Verify zero cross-customer location leaks (`gts_os_estimates` / `gts_os_projects` joining `gts_os_customer_locations` where `l.customer_id <> record.customer_id`) and confirm `gts_os_customer_account_summary()` matches pre-consolidation totals.
5. **Full Database Restore Fallback:** Reserve full Supabase PITR / backup restoration (Section 2) only for multi-account or catastrophic data-integrity incidents where targeted reversal is insufficient.

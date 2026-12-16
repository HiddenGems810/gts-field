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

## 5. Targeted Customer Restructuring Recovery Procedure (Exact-ID & Version-Checked)

Because source accounts are **never deleted** and every consolidation writes an authoritative record to `public.gts_os_customer_restructures`, a single-account consolidation can be reversed surgically without rolling back unrelated production work. **Always scope recovery by exact pre-consolidation record IDs and version checks** — never use broad `where primary_location_id = ...` updates that could accidentally revert proposals or projects created *after* consolidation.

1. **Capture the Exact Pre-Consolidation Manifest (Before Running Consolidation):**
   Record the exact source/destination customer `version` numbers and the exact UUID arrays for every linked table (`gts_os_customer_contacts`, `gts_os_opportunities`, `gts_os_communications`, `gts_os_warranties`, `gts_os_service_agreements`, `gts_os_service_requests`, `gts_os_estimates`, `gts_os_projects`, and any existing `gts_os_customer_locations`).
2. **Locate the Restructure Audit Record (Read-Only):**
   ```sql
   select id, created_at, source_customer_id, destination_customer_id, status, summary
   from public.gts_os_customer_restructures
   where source_customer_id = '<source_customer_id>'
   order by created_at desc
   limit 5;
   ```
3. **Execute Exact-ID, Version-Checked Forward-Recovery Transaction (Admin / DBA Reviewed):**
   ```sql
   do $$
   declare
     v_src_id uuid := '<source_customer_id>';
     v_dst_id uuid := '<destination_customer_id>';
     v_restructure_id uuid := '<restructure_id>';
     v_converted_loc_id uuid := '<converted_location_id>';
     v_expected_src_version int := <post_merge_source_version>;
     v_expected_dst_version int := <post_merge_destination_version>;

     -- Exact pre-consolidation IDs captured in Step 1 (never broad location-based predicates!)
     v_contact_ids uuid[] := array[<contact_ids>]::uuid[];
     v_opportunity_ids uuid[] := array[<opportunity_ids>]::uuid[];
     v_comm_ids uuid[] := array[<communication_ids>]::uuid[];
     v_warranty_ids uuid[] := array[<warranty_ids>]::uuid[];
     v_agreement_ids uuid[] := array[<service_agreement_ids>]::uuid[];
     v_service_ids uuid[] := array[<service_request_ids>]::uuid[];
     v_estimate_ids uuid[] := array[<estimate_ids>]::uuid[];
     v_project_ids uuid[] := array[<project_ids>]::uuid[];
     v_subsequent_refs int := 0;
   begin
     -- 0) Fail-closed optimistic version check on BOTH source and destination
     if (select version from public.gts_os_customers where id = v_src_id for update) <> v_expected_src_version then
       raise exception 'Source customer version changed concurrently; aborting recovery' using errcode = '40001';
     end if;
     if (select version from public.gts_os_customers where id = v_dst_id for update) <> v_expected_dst_version then
       raise exception 'Destination master customer version changed concurrently; aborting recovery' using errcode = '40001';
     end if;

     -- 1) Restore source customer to active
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
     where id = v_src_id;

     -- 2) Restore exact pre-consolidation operational, commercial, and relationship records ONLY
     update public.gts_os_customer_contacts set customer_id = v_src_id
       where customer_id = v_dst_id and id = any(v_contact_ids);
     update public.gts_os_opportunities set customer_id = v_src_id
       where customer_id = v_dst_id and id = any(v_opportunity_ids);
     update public.gts_os_communications set customer_id = v_src_id
       where customer_id = v_dst_id and id = any(v_comm_ids);
     update public.gts_os_warranties set customer_id = v_src_id
       where customer_id = v_dst_id and id = any(v_warranty_ids);
     update public.gts_os_service_agreements set customer_id = v_src_id
       where customer_id = v_dst_id and id = any(v_agreement_ids);
     update public.gts_os_service_requests
       set customer_id = v_src_id,
           location_id = case when location_id = v_converted_loc_id then null else location_id end
       where customer_id = v_dst_id and id = any(v_service_ids);

     update public.gts_os_estimates
     set customer_id = v_src_id,
         primary_location_id = case when primary_location_id = v_converted_loc_id then null else primary_location_id end,
         location_ids = array_remove(coalesce(location_ids, '{}'::uuid[]), v_converted_loc_id)
     where customer_id = v_dst_id and id = any(v_estimate_ids);

     update public.gts_os_projects
     set customer_id = v_src_id,
         primary_location_id = case when primary_location_id = v_converted_loc_id then null else primary_location_id end,
         location_ids = array_remove(coalesce(location_ids, '{}'::uuid[]), v_converted_loc_id)
     where customer_id = v_dst_id and id = any(v_project_ids);

     -- 3) Deactivate converted location ONLY if zero subsequently created master records reference it
     select
       (select count(*) from public.gts_os_estimates where primary_location_id = v_converted_loc_id or v_converted_loc_id = any(coalesce(location_ids, '{}'::uuid[]))) +
       (select count(*) from public.gts_os_projects where primary_location_id = v_converted_loc_id or v_converted_loc_id = any(coalesce(location_ids, '{}'::uuid[]))) +
       (select count(*) from public.gts_os_service_requests where location_id = v_converted_loc_id)
     into v_subsequent_refs;

     if v_converted_loc_id is not null and v_subsequent_refs = 0 then
       update public.gts_os_customer_locations
       set active = false,
           site_notes = trim(coalesce(site_notes, '') || ' [Reversed via targeted restructure recovery]')
       where id = v_converted_loc_id;
     end if;

     -- 4) Bump destination version and record recovery audit event
     update public.gts_os_customers set updated_at = now(), version = version + 1 where id = v_dst_id;

     insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, action, details)
     select organization_id, 'customer', id, 'customer_merge_reversed',
            jsonb_build_object(
              'restructure_id', v_restructure_id,
              'converted_location_id', v_converted_loc_id,
              'subsequent_master_refs_preserved', v_subsequent_refs
            )
     from public.gts_os_customers where id = v_src_id;
   end $$;
   ```
4. **Post-Recovery Verification:** Verify zero cross-customer location leaks, confirm all pre-consolidation records and `gts_os_customer_account_summary()` totals match the pre-consolidation baseline, and confirm any subsequently created master records remain untouched. Rehearsal proof: `supabase/tests/cl09a_recovery_rehearsal.sql`.
5. **Full Database Restore Fallback:** Reserve full Supabase PITR / backup restoration (Section 2) only for catastrophic or multi-account incidents where targeted reversal is insufficient.

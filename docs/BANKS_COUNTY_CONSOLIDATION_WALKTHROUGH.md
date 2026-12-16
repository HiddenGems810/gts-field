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

## 5. Rollback / Recovery Reference

- Source accounts are **never deleted**; every consolidation writes an immutable record to `gts_os_customer_restructures` and `gts_field_audit_events`.
- If executed against the wrong destination account or legal-entity setting, restore `soyispnlyjaudagosvcv` to the pre-consolidation backup timestamp recorded in Section 2.

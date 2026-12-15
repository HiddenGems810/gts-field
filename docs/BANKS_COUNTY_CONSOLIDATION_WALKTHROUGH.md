# Supervised Account Consolidation Walkthrough (Multi-Site Master Account)

**Purpose:** Step-by-step operational guide for Georgia Technology Systems administrators to safely reorganize separately entered school/site customer records (e.g., the Banks County school sites) under one **Master Customer Account** without losing locations, proposals, projects, service calls, documents, or historical financial attribution.

> **Safety Boundary:** Do not execute this procedure on production accounts until the GTS owner explicitly authorizes the target master account and legal billing entity mapping.

---

## 1. Recovery Prerequisites (Before Any Production Consolidation)

1. **Take a Database Snapshot / Backup:** Capture a manual Supabase backup or verify PITR checkpoint on `soyispnlyjaudagosvcv` and record the exact timestamp.
2. **Confirm Admin Role:** Sign in as an authorized `admin` or `executive` user (project managers, billing managers, and technicians are intentionally blocked from merging or archiving accounts).
3. **Confirm Legal Billing Entity:** Verify whether the individual school/site entries share the **same legal billing entity** (e.g., one school district AP department) or represent **distinct legal entities**.
   - *Same legal billing entity:* You may check **"Same legal billing entity — also move accepted proposal(s) under the destination master account"** during merge so accepted proposals and their linked projects move together.
   - *Distinct legal entities:* Leave that box **unchecked** — accepted proposals and their linked projects remain attributed to the preserved merged source record while still rolling up into the master account's consolidated financial summary.

---

## 2. Prepare the Master Customer Account

1. Navigate to **Customers** (`/workspace/pipeline?section=customers`).
2. Either select the existing district/master account or click **+ Add Customer** to create the single master corporate/district account:
   - Set **Account Type** to **Regional Account** (or **National Multi-Location Account**).
   - Enter the district/corporate billing contact, AP email, billing address, payment terms, and tax-exempt setting.
3. If the master account does not yet have its primary campus/district office listed, open the master profile → **Locations** → **+ Add Location** and add it.

---

## 3. Consolidate Each Separate Site Account (Repeat Per Site Entry)

1. Return to **Customers** (**Active** tab) and click **Open Profile →** on a separately entered site account (e.g., an individual school record).
2. *(Optional)* If that site account does not yet have a physical location row under its **Locations** tab, add its physical site name & street address first so it carries over cleanly as a structured location under the master account.
3. Click **Merge into Master** in the top-right **Account Actions** bar.
4. **Select Destination Master Customer Account:** Choose the master district account from the dropdown.
5. **Review the Dependency Preview (`What Moves vs. What Remains`):**
   - Confirm exact counts of **Physical Locations**, **Contacts**, **Service Calls**, **Draft Proposals**, **Accepted Proposals**, **Projects**, **Invoices**, and **Payments**.
   - For each physical location listed under **Physical Location Mapping & Duplicate Resolution**:
     - Choose **"Move as new physical location under destination master"** for distinct campuses/buildings; OR
     - Choose **"Merge as duplicate into: `<existing master location>`"** if the exact same building already exists on the master account (this re-points proposals, projects, service calls, and shifts to the canonical location and deactivates the duplicate without deleting history).
6. **Review Contractual & Client Portal Safeguards:**
   - **Invoices & Payments:** Historical issued invoices and payments remain attributed to the preserved merged source record to protect legal billing audit history, while automatically rolling up into the master account's financial summary (with zero double-counting).
   - **Client Portal Access:** If active Client Portal users exist on the source account, GTS OS **never** silently transfers their permissions — review and re-authorize their location-scoped access explicitly after consolidation.
7. Check **"I confirm this account restructuring and understand the source account will be archived as Merged"** and click **Consolidate Account**.

---

## 4. Historical Financial Reconciliation & Post-Consolidation Verification

After consolidating all site entries into the master account:

1. **Verify Active Directory:** Under **Customers → Active**, confirm only the single Master Customer Account appears in active searches and new Proposal / Service Call dropdowns.
2. **Verify Traceable History:** Under **Customers → Merged**, confirm each consolidated site account is preserved as `MERGED` with a direct link to the Master Account.
3. **Verify Locations & Filtering:** Open the Master Account → **Locations** tab and confirm every physical campus/site appears once with accurate addresses. Use the **Filter by Location** dropdown at the top of the profile to verify site-scoped filtering of proposals, projects, and service calls.
4. **Reconcile Master Account Financials (`Overview` tab):**
   - Compare **Contract Value**, **Invoiced**, and **AR Balance** on the Master Account `Overview` KPI strip against the pre-consolidation sum of all consolidated accounts.
   - Because `gts_os_customer_account_summary()` uses cycle-safe recursive aggregation with `DISTINCT` project and invoice IDs (including multi-level nested merges `C → B → A`), total Contract Value, Invoiced, Collected, and AR Balance must match the pre-consolidation sum to the exact cent with zero duplicate counting.
5. **Verify Audit Trail:** Confirm `customer_merged` entries are recorded in `gts_field_audit_events` and `gts_os_customer_restructures`.

---

## 5. Rollback / Recovery Reference

- Source accounts are **never deleted** during consolidation; every merge is recorded in `gts_os_customer_restructures` with a full JSON summary of moved/merged counts and original IDs.
- If a consolidation was executed against the wrong destination account, restore from the pre-consolidation Supabase snapshot taken in Step 1 (or execute a targeted forward-correction SQL script reviewed by an administrator before running).

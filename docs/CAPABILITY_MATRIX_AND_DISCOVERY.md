# GTS OS — Competitive Intelligence & Capability Matrix

**Research Sources:** Live public inspection of `connecteam.com` and `quickbooks.intuit.com`, Connecteam Developer REST API documentation, Intuit QuickBooks Online REST API (`LinkedTxn`, Estimate, Invoice, Payment, JournalEntry, Projects) documentation, and commercial security FSM patterns (ServiceTitan / Jobber).  
**Boundary Note:** No private company accounts, employee data, or QuickBooks/Connecteam subscriptions were accessed.

---

## 1. Classification Legend

- **[VERIFIED]**: Directly observed on vendor public pages, tier comparison tables, API documentation, or current repository files.
- **[INFERRED]**: High-confidence operational conclusion derived from commercial low-voltage/surveillance contracting structure and vendor limitations.
- **[REQUIRES CONFIRMATION]**: Must be verified against Georgia Technology Systems' actual headcount, payroll provider, CPA workflow, tax nexus, and contract billing practices before retirement of legacy tools.

---

## 2. Connecteam vs. QuickBooks vs. GTS OS Capability Matrix

| Capability | Source Platform & Evidence | Evidence Class | Operational Friction / Gap in Incumbent | GTS OS Target Ownership & Build Strategy |
|---|---|---|---|---|
| **Mobile Time Clock, Breaks & Overtime Rules** | Connecteam Operations Hub: digital punches, break rules, auto clock-out, overtime aggregation (`GET /timesheet`, `/time-activities`) | **[VERIFIED]** | Free Small Business caps at 10 users & **excludes Payroll Integration**; 11+ users move to per-hub 30-seat base billing; Time Tracking in QBO requires extra Workforce Premium/Elite add-on ($88–$134/mo + $13–$17/emp/mo) | **Build Internally (`GTS Operations`)**: Native job-linked clock-in/break/clock-out state machine flowing directly into Project Labor Costing & Payroll CSV export |
| **Geofencing & Location Validation** | Connecteam Operations Hub (gated to Advanced: 10 sites, Expert+: unlimited); QBO Workforce Elite ($134+$17/emp) | **[VERIFIED]** | Gated to higher tiers; detached from approved project site coordinates and schematic zones | **Build Internally (`GTS Operations` + `GTS Control`)**: Configurable policy (`disabled`, `city_zone_only`, `site_radius_verified`) with explicit technician privacy notice |
| **Job Scheduling, Crew Dispatch & Conflicts** | Connecteam Operations Scheduler API (`/scheduler/v1/shifts`); QBO Workforce Premium+ | **[VERIFIED]** | Separate pricing tiers; Connecteam schedules know shift slots but do **not** know site-plan approval status, camera serials, or estimate readiness | **Build Internally (`GTS Operations` -> `GTS Field`)**: Unified dispatch bound directly to approved projects, conflict checks, and certification validity |
| **Forms, Safety Checklists & Commissioning** | Connecteam Operations Forms (conditional questions capped at 2 on Advanced; summary/trigger reports gated to Expert+) | **[VERIFIED]** | Generic form builder with no native understanding of IP cameras, NVRs, VLANs, floorplan coordinates, or installation closeout locks | **Build Internally (`GTS Field`)**: Native surveillance commissioning schedules, schematic pins, magic-byte/decode + SHA-256 photo validation, and immutable review rounds |
| **Directory, Certifications & Leave Requests** | Connecteam Communications & HR & Skills Hubs (sold separately from Operations Hub) | **[VERIFIED]** | Purchasing Operations Hub gives only "Limited Plan access" to Communications/HR Hubs—stacking per-seat fees per hub | **Build Internally (`GTS Operations`)**: Single unified directory, license/OSHA/manufacturer expiration alerts, announcements, and PTO tracking |
| **Estimates & Proposals with E-Sign / Scope** | QuickBooks Online (`Simple Start`+); ServiceTitan/Jobber commercial quoting | **[VERIFIED]** | QBO Free allows only 1 estimate/mo; QBO estimates are accounting rows—no floorplan revision link, camera schedule auto-generation, or install checklist | **Build Internally (`GTS Finance`)**: Domain-native estimates that convert atomically into Projects + Work Orders + Device Schedules |
| **Progress / Milestone Invoicing & Change Orders** | QuickBooks Online **Plus & Advanced** ($140–$340/mo list) via `LinkedTxn`; ServiceTitan commercial draw schedules | **[VERIFIED]** | Excluded from QBO Simple Start & Essentials; QBO API has no one-step Estimate->Project->Invoice orchestration; formal change orders absent in basic QBO | **Build Internally (`GTS Finance`)**: Configurable milestone billing (Deposit / Rough-In / Commissioning), gated Change Orders, and Operational-before-Final-Invoice lock |
| **Job Costing (Labor + Materials vs. Contract)** | QuickBooks Online **Plus** (Basic) & **Advanced** (Enhanced/Construction Financials AI, $340/mo) | **[VERIFIED]** | Labor time and field material expenses live in separate apps (Connecteam vs. QBO) unless upgraded to QBO Elite Workforce + Advanced | **Build Internally (`GTS Finance` + `GTS Intelligence`)**: Traceable real-time job costing combining approved Operations timesheets + project expenses + change orders |
| **Customer Portal (Quotes, Invoices, Warranties)** | Jobber Client Hub / ServiceTitan Customer Portal; basic invoice links in QBO | **[VERIFIED]** | Incumbent portals either leak limited accounting state or cannot show verified surveillance closeout packages and camera serial warranties | **Build Internally (`GTS Client`)**: Zero-trust sanitized projection stripping internal wage/cost/PM notes while exposing status, estimates, invoices, service requests, and serial warranties |
| **Formal Double-Entry GL, Bank Reconciliation & Tax** | QuickBooks Online General Ledger (`JournalEntry`, Bank Feeds, Chart of Accounts, Balance Sheet, Sales Tax Filing) | **[VERIFIED]** | High regulatory/GAAP audit liability; bank feeds & tax filings require regulated integrations and CPA sign-off | **External / Staged Infrastructure**: Transactional Billing lives inside GTS OS immediately with Chart-of-Accounts CSV/IIF/JSON journal export; double-entry GL schema stays disabled until CPA verification |
| **Live Payroll ACH Disbursement & Tax Penalty Protection** | QuickBooks Workforce / Gusto / ADP | **[VERIFIED]** | NACHA ACH transmission, W-2/941 tax remittance, multi-state withholding compliance | **External Payroll Rails**: GTS OS generates verified overtime/rate payroll export batches; actual ACH/tax remittance remains on licensed payroll rails until authorized |
| **Live Card / ACH Merchant Payment Capture** | QuickBooks Payments / Stripe | **[VERIFIED]** | PCI-DSS scope (cardholder data must never be stored directly in app DB) | **External PSP Boundary**: Use tokenized payment gateway (Stripe/PSP webhooks) later; record reconciliation entries manually or via verified webhook in GTS Finance |
| **Company Historical Payroll & Chart of Accounts Structure** | GTS internal QuickBooks Online tier, Connecteam user count, state overtime/break rules, and retention policies | **[REQUIRES CONFIRMATION]** | Exact number of active Connecteam seats, QBO edition (`Plus` vs `Advanced`), custom GL account codes, and multi-state tax jurisdictions vary by company setup | Must confirm during Phase 2 onboarding workshop using Import Previews & Dry-Run Reconciliation |

---

## 3. Transactional Billing vs. Complete Accounting System (Critical Architectural Boundary)

| Concern | Transactional Operations & Billing (`Active in GTS OS`) | Complete General Ledger & Statutory Accounting (`Locked Until CPA Sign-Off`) |
|---|---|---|
| **Primary Objects** | Estimates, Change Orders, Milestones, Customer Invoices, Payment Receipts, Project Expenses, Job Labor Costing | Chart of Accounts, Balanced Double-Entry Journal (`DR == CR`), Trial Balance, Balance Sheet, P&L, Bank Reconciliation, Period Close |
| **Source of Truth Timing** | Real-time operational events (PM approval + Billing Review triggers Draft -> Issued Invoice) | Monthly/quarterly accounting close, tax accrual adjustments, fixed asset depreciation, tax filing |
| **GTS OS Handling** | Integer-cents calculation, duplicate-invoice idempotency guard, operational quality gate, AR balance tracking | Schema blueprint defined in Postgres (`gts_os_gl_accounts`, `gts_os_gl_journal_entries`), CSV/QBO Journal Export ready now; **live GL posting disabled behind CPA sign-off gate** |

---

## 4. High-Leverage Industry Automation Opportunities (Surveillance & Low-Voltage)

1. **Estimate-to-Commissioning Auto-Seeding**: Line items on an approved camera/NVR estimate automatically provision Work Order Device Schedules (`CAM-01`, `NVR-01`, mount specs, VLAN slots) — eliminating double-entry between sales quotes and field packets **[INFERRED]**.
2. **Quality-Gated Billing Separation**: Prevents premature invoicing caused by a technician marking a job "done" in the field before PM verification of coverage angles, weather-sealing, and VMS recording **[VERIFIED in GTS workflow boundaries]**.
3. **Serial-Bound Warranty Registry**: Verified device serial numbers and NVR channels captured in GTS Field feed straight into the Customer Portal's Warranties & Service Requests view without re-typing **[INFERRED]**.
4. **Traceable Profitability & Leak Detection**: Surfaces unbilled completed milestones (`Revenue Awaiting Invoicing`), unapproved overtime, and chronic correction hotspots (`CAM-02` / weather-seal failures) automatically from operational truth **[VERIFIED architecture]**.

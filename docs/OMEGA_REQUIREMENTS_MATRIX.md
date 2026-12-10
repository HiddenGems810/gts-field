# GTS OS — Project Omega Requirements Traceability Matrix & Completion Dashboard

> **Source Baseline:** `GTS_OS_Client_Requirements.md` (gitignored per confidentiality boundary §4/§13)  
> **Machine-Readable Matrix:** [OMEGA_REQUIREMENTS_MATRIX.json](./OMEGA_REQUIREMENTS_MATRIX.json)  
> **Governing Protocols:** [ENTERPRISE_100_PROTOCOL.md](./ENTERPRISE_100_PROTOCOL.md) · [FINALITY_PROTOCOL.md](./FINALITY_PROTOCOL.md)

---

## Live Completion Dashboard (Updated after Phases 1–4 Native Verification)

| Metric | Count | Notes |
|---|---:|---|
| Total Tracked Requirement Groups (Sections 1–19) | **26** | Full client specification mapped |
| Implemented & Verified (`implemented_verified`) | **21** | Verified via 32/32 unit tests, 11-migration PG17 replay, native local Supabase E2E (`omega-phase1-e2e.mjs`, `omega-phases234-e2e.mjs`, `sovereign-e2e-auth.mjs`), and 11-gate `verify:sovereign` |
| Partially Implemented / Awaiting Live Employee Testing | **2** | Human usability sessions (`EMPLOYEE_USABILITY_TEST_SCRIPT.md`) & multi-branch activation |
| Blocked by External Dependency (`blocked_external`) | **1** | `REQ-16` live outbound SMTP/OAuth email delivery (`DEC-05`, requires GTS mail provider credentials) |
| Awaiting Client Decision (`awaiting_client_decision`) | **2** | `REQ-03.1` background GPS policy (`DEC-01`/`DEC-02`; foreground opt-in clock-in/out built & verified); `REQ-12/13` QuickBooks write-back (`DEC-03`; `gl_production_enabled = false`) |
| Client Decisions Register (`DEC-01`–`DEC-11`) | **11** | Open for GTS executive confirmation |

---

## Verified Execution Milestones

### Phase 1 — Core Operations & Scheduling (`implemented_verified`)
- **Migration:** `supabase/migrations/20261211090000_omega_phase1_core_ops.sql`
- **Capabilities Verified:**
  - Expanded 6-role RBAC (`admin`, `account_manager`, `project_manager`, `service_manager`, `billing_manager`, `technician`) + `custom_permissions` + `gts_os_update_member_access()`.
  - Master Company Scheduling Calendar (`ScheduleManpowerPanel.tsx`), Projected Manpower Engine (`lib/omega-scheduling.ts`, exact match to Section 4.2: 240h capacity, 136h confirmed, 16h tentative, 16h PTO, 72h unallocated, 67.9% utilization), Time-Off approvals, and real-time Notifications.
  - Independent Service Calls (`ServiceCallsPanel.tsx`, `gts_os_create_service_call()`, `SVC-YYYY-XXXX`).
  - Mobile Technician Portal (`TechnicianPortalTabs.tsx`: `My Jobs`, `My Schedule`, `Clock In / Out` with opt-in location disclosure, `Daily Report` with e-signature & branded PDF export, `Time Off`) + 12-folder private project document structure (`gts-project-docs` bucket isolating restricted financial folders from technicians).
  - Global Business Hub Quick Search (customers, proposals, jobs, service calls).

### Phase 2 — Sales & Project Management (`implemented_verified`)
- **Migration:** `supabase/migrations/20261211120000_omega_phases2_3_4_enterprise.sql`
- **UI:** `components/omega/SalesOpsPanel.tsx` (`/workspace/pipeline?section=ops`)
- **Capabilities Verified:**
  - CRM Opportunities pipeline (`gts_os_opportunities`, 8 stages, cross-org RLS verified).
  - Interactive 19-Item Project Milestone Checklist (`gts_os_project_milestones`, `gts_os_ensure_project_milestones()`, recording completer & timestamp).
  - Purchasing & Material Management (`gts_os_vendors`, `gts_os_material_requests`, `gts_os_purchase_orders` with partial delivery/backorder states; technicians can submit requests but are denied PO creation).
  - Authoritative Change Order Approval (`gts_os_approve_change_order()` with idempotent replay and technician denial `42501`).
  - Customer Communications Log (`gts_os_communications`; outbound SMTP/OAuth remains gated on `DEC-05`).

### Phase 3 — Financial Management (`implemented_verified`, QuickBooks Authority Preserved)
- **Migration:** `supabase/migrations/20261211120000_omega_phases2_3_4_enterprise.sql`
- **UI & Engine:** `components/omega/FinanceReportsPanel.tsx` (`/workspace/pipeline?section=finance`) + `lib/omega-finance.ts`
- **Capabilities Verified:**
  - Atomic Accounts Receivable Payments (`gts_os_record_payment()`, partial + full payment tracking, DB-level overpayment rejection `23514`, technician denial `42501`).
  - Expanded 10-category Project Expenses (`gts_os_expenses`).
  - Restricted Executive Profitability (`gts_os_project_financial_summary()` + `computeProjectProfitability()`, matching Section 13.3 `$105k / $65k / $70k / $35k / 33.3%`, never fabricating 100% margins when zero costs are recorded, strictly denied to technicians & cross-org users with `42501`).
  - Formula-injection-safe Executive CSV Report Export (`buildCsvDocument()`).
  - `gl_production_enabled = false` preserved; QuickBooks remains accounting authority until `DEC-03`.

### Phase 4 — Advanced Functionality (`implemented_verified` for Approved Scope)
- **Capabilities Verified:**
  - Preventive Maintenance & Recurring Service Agreements (`gts_os_service_agreements`).
  - Lightweight Shop Inventory (`gts_os_inventory_items`, read-only for technicians, manager-only mutations, strict cross-org isolation).
  - Executive Reporting CSV export + Global Search + Notification Center (`NotificationBell.tsx`).

### Addendum — National Multi-Location Accounts (60+ Sites) & Long-Range Scheduling (`implemented_verified` on isolated branch `omega/national-accounts-long-range`)
- **Migration:** `supabase/migrations/20261212090000_omega_national_accounts_long_range.sql` (12th migration, verified on native local Supabase & PG17 replay; held from production pending owner promotion approval).
- **Capabilities Verified (`tests/omega-addendum-e2e.mjs` Scenarios A–N + `tests/omega-addendum.test.ts`):**
  - Master Customer Profile (`CustomerProfilePanel.tsx`) supporting 60+ physical locations under 1 customer account, location search/sort, location-level filter, billing exceptions, linked subsidiaries, and bulk CSV import with preview & duplicate detection (`gts_os_bulk_import_locations`).
  - Anti-double-counting Account-Level & Location-Level financial aggregation (`gts_os_customer_account_summary`, denied to technicians & cross-org users `42501`).
  - Adaptive Planning Horizons (`Day`, `1W`, `2W`, `4W`, `10W`, `Month`, `Custom`) with detailed daily matrix (`<= 2W`) and compressed weekly capacity & overallocation matrix (`4W`–`10W+`), plus 120-day scheduling RPC (`gts_os_schedule_assignment_v2`) with authoritative physical `location_id`.

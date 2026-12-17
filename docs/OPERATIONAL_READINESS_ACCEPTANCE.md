# REQ-CL-13 — Operational Readiness, Required Information & Dispatch Accountability

**Release Candidate Branch:** `omega/operational-readiness`  
**Additive Migration:** `supabase/migrations/20261217180000_omega_operational_readiness.sql` (Migration #25)  
**Shared Policy Engine:** `lib/operational-readiness.ts`  
**Unit Tests:** `tests/operational-readiness.test.ts`  
**SQL Acceptance Suite:** `supabase/tests/cl13_operational_readiness.sql`

---

## 1. Confirmed & Proposed Required-Field Policy

- **Default Policy (pending owner confirmation on whether both phone & email should ever be simultaneously mandatory):**
  - Point-of-Contact (POC) name: **Required** (rejects whitespace-only and placeholder tokens like `TBD`, `N/A`, `None`, `Test`, `---`).
  - Contact method: **At least one valid phone (≥7 non-repeating digits) OR valid email required**; both encouraged; phone preferred for onsite dispatch.
  - Physical service address: **Required** for service tickets, formal proposals, active work orders, and published customer-facing shifts (not required for corporate master customer accounts without sites yet).
  - Work instructions: **Meaningful scope of work OR ≥1 actionable task required** (eliminates duplicate re-entry when structured tasks already define the work).
  - Historical records: **Preserved intact** (zero destructive constraints; existing incomplete records surface a non-destructive `Information Needed` badge).

## 2. 4-Tier Point-of-Contact Resolution Hierarchy (REQ-CL-13A)

1. Explicit assignment/ticket-specific contact override (never overwrites master customer).
2. Linked service ticket or work order contact snapshot.
3. Saved physical customer location contact (`site_contact_name`, `site_contact_phone`, `site_contact_email`).
4. Explicitly confirmed customer-level contact (`contact_name`, `contact_phone`, `contact_email`).

## 3. Requirement Traceability Matrix

| ID | Requirement | Authoritative Enforcement | UI / Workflow Surface | Automated Verification |
|---|---|---|---|---|
| **REQ-CL-13** | Centralized Operational Readiness | `gts_field_private.is_meaningful_text`, `is_valid_phone`, `is_valid_email`, `has_valid_contact_method`, `lib/operational-readiness.ts` | Shared across Customers, Service Tickets, Schedule, Tech View | `tests/operational-readiness.test.ts`, `cl13_operational_readiness.sql` |
| **REQ-CL-13A** | Structured POC Inheritance & Historical Integrity | `contact_phone` on `gts_os_customers`; `poc_*` + `access_instructions` snapshots on `estimates`, `projects`, `work_orders`, `service_requests`, `shifts` | `CustomerProfilePanel.tsx`, `ServiceCallsPanel.tsx`, `ScheduleManpowerPanel.tsx` | `C01-C06`, `P01-P05`, `S07-S08` |
| **REQ-CL-13B** | Service Ticket & Job Readiness | `gts_os_create_service_call()` enforces customer + address + POC + phone/email + (description OR tasks); tech/schedule optional | `ServiceCallsPanel.tsx` (reorganized 4-group compact intake + live readiness gate) | `S01-S08` |
| **REQ-CL-13C** | Publication Readiness Gate (All Pathways) | `trg_guard_shift_operational_readiness` on `gts_os_shifts` + `gts_os_schedule_assignment_v2` + `gts_os_update_shift_assignment` + `gts_os_bulk_duplicate_shifts` + tightened `os_shifts_select` RLS | `ScheduleManpowerPanel.tsx` (Pre-Publication Readiness Checklist, internal activity types, tentative drafts) | `D01-D14` |
| **REQ-CL-13D** | Technician Dispatch Experience & Notification Integrity | `gts_os_technician_dispatch_feed()` (published shifts only, zero financial leakage) + notifications gated strictly to published confirmed shifts after readiness passes | `TechnicianPortalTabs.tsx` (Address + Maps Directions ↗, POC Call/Email, Scope, Access Instructions, ShiftTaskChecklist) | `D03`, `D06`, `D13`, `R01` |

## 4. Remaining Client Decisions

1. Confirm whether **phone OR email** (current default, phone preferred) is sufficient for all active customers/tickets, or whether **both** phone and email should be required on specific account tiers.
2. Authorize production promotion of PR #44 and execution of additive Migration #25 against live Supabase (`soyispnlyjaudagosvcv`).

# GTS OS — Project Omega Requirements Traceability Matrix & Completion Dashboard

> **Source Baseline:** `GTS_OS_Client_Requirements.md` (gitignored per confidentiality boundary §4/§13)  
> **Machine-Readable Matrix:** [OMEGA_REQUIREMENTS_MATRIX.json](./OMEGA_REQUIREMENTS_MATRIX.json)  
> **Governing Protocols:** [ENTERPRISE_100_PROTOCOL.md](./ENTERPRISE_100_PROTOCOL.md) · [FINALITY_PROTOCOL.md](./FINALITY_PROTOCOL.md)

---

## Live Completion Dashboard (Derived from Matrix)

| Metric | Count |
|---|---:|
| Total Tracked Requirement Groups (Sections 1–19) | **26** |
| Implemented & Verified (`implemented_verified`) | **0** *(advancing through Phase 1 now)* |
| Partially Implemented (`partially_implemented`) | **10** |
| Prototype Only (`prototype_only`) | **2** |
| Not Yet Implemented (`not_implemented`) | **12** |
| Blocked by External Dependency (`blocked_external`) | **1** *(REQ-16 outbound company email SMTP/OAuth)* |
| Awaiting Client Decision (`awaiting_client_decision`) | **1** *(REQ-03.1 background GPS policy; foreground opt-in clock-in/out built in Phase 1)* |
| Client Decisions Register (`DEC-01`–`DEC-11`) | **11** |

---

## Execution Roadmap (Dependency-Ordered)

### Phase 1 — Core Operations & Scheduling *(ACTIVE)*
- **REQ-02:** Expanded 6 roles (`admin`, `account_manager`, `project_manager`, `service_manager`, `billing_manager`, `technician`), customizable per-employee permissions, account activation/deactivation.
- **REQ-03 (3.2–3.5) & REQ-10:** Mobile Technician Portal (`My Jobs`, `My Schedule & PTO`, `Clock In / Out` with opt-in location disclosure, `Daily Job Report` with e-signature & branded PDF export, permission-filtered `Job Documents` 12-folder structure).
- **REQ-04 (4.1–4.4):** Master Company Scheduling Calendar (Day / Week / Month, crews, multi-day, confirmed vs tentative, color-coding), Projected Manpower Availability Engine (capacity, confirmed, tentative, PTO, unallocated, utilization %, conflict detection), Time-Off Approval workflow, and real-time Notifications.
- **REQ-06 & REQ-14:** Multi-contact & multi-location Customer Management + Independent Service Call Tickets (`SVC-YYYY-XXXX`).
- **REQ-05 & REQ-19:** Role-specific Executive/Management Dashboard, Global Search (customer, project, job #, service ticket), and Centralized Notification Center.

### Phase 2 — Sales & Project Management *(NEXT)*
- **REQ-07:** CRM Opportunities (6 stages + archived lost/declined), Account Manager assignment, follow-up dates, proposal revisions, electronic approval & automated project conversion.
- **REQ-08 & REQ-09:** Interactive 19-item Project Milestone Checklist (recording responsible user & timestamp), punch-list items & estimated vs actual hours.
- **REQ-11 & REQ-15:** Purchasing & Material Management (material requests, vendors, POs, partial deliveries, backorders) + Change Order Management (auto-revising contract value).
- **REQ-16:** Standardized communication templates & communication log (outbound SMTP/OAuth ready for client credentials).

### Phase 3 — Financial Management
- **REQ-12 & REQ-13:** Contract values + approved COs, 50% deposit tracking, progress/final billing, AR aging & overdue flags, Expense & receipt management, automated labor costing from time entries, committed & projected final costs, and restricted Executive Profitability dashboard (`gl_production_enabled = false`, QuickBooks authority preserved).

### Phase 4 — Advanced Functionality
- **REQ-17:** Executive Sales, Operational & Financial Reporting with multi-dimension filters and PDF/CSV export.
- **Customer Portal, Preventive Maintenance & Recurring Service Agreements, Warehouse/Inventory (lightweight), Multi-Branch Readiness.**

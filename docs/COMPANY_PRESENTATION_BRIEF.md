# GTS Field V2 — Company Presentation & Approval Brief

**Branch:** `v2-field-operations` (preserves `main` and `client-preview` untouched)  
**Environment Scope:** Local-first prototype with synthetic work-order data (`NOT PRODUCTION`)  
**Prepared For:** Leadership, Field Operations, Project Management & Security Review

---

## 1. Executive Upgrade Summary (V1 -> V2)

| Area | V1 Baseline | V2 Next-Generation Upgrade |
|---|---|---|
| **Work Order Scope** | Single hard-coded workflow demo (`DEMO-1048`) | **Command Center** managing 6 independent synthetic work orders across `In Progress`, `Upcoming`, `Awaiting Review`, `Correction Open`, `Completed`, and `Cancelled`, plus new work-order creation |
| **Field Execution** | Generic 5-item checklist & simple file picker | **Device-by-device commissioning** (camera codes, mount types, VLAN/IPs, cable labels, device notes), interactive SVG floorplan pins, fullscreen lightbox zoom, and field guidance |
| **Quality Control (PM)** | Single overwritable manager string | **Dedicated PM Review Desk** with mandatory gate enforcement (cannot approve incomplete work), device/check-targeted correction flags, and immutable multi-round `reviewHistory` |
| **Workflow Integrity** | Inline client UI toggles | **Pure validated state machine** (`lib/domain/workflow.ts`) enforcing legal phase transitions, role boundaries, lock protection, and duplicate-submission blocking |
| **Evidence Hardening** | Basic size check | **Magic-byte inspection + real bitmap decode verification**, resolution bounds (`32..16,384 px`, `64 MP`), SHA-256 duplicate blocking, metadata/name sanitization, and labeled `SYNTHETIC DEMO SPECIMEN` visuals |
| **Offline & Storage** | Monolithic single-object IndexedDB store | **IndexedDB v2** (`workOrders`, `records`, `blobs`, `meta`), V1 auto-migration, serialized write queues, quota alerts, JSON export, cross-tab sync, plus **scoped offline PWA shell** (`public/sw.js`) |
| **Closeout Delivery** | Basic preview card | **Print/PDF-verified closeout package** (`CO-DEMO-...` doc ID, `GTS-XXXXXXXX-XXXXXXXX` digest, checklists, device table, SHA photo manifest, field notes, multi-round review trail) |
| **Framework Security** | `next@16.4.2` advisory warning | Patched to **`next@16.5.0`** (`0` vulnerabilities), `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, and strict SW CSP |

---

## 2. Live 3-Minute Presentation Walkthrough Script

Use this sequence when demonstrating GTS Field V2 live in desktop or mobile viewport:

1. **Presentation Overview (`/demo/walkthrough`) — 30 sec**
   - Step through the 8-stage lifecycle summary from work order setup to closeout and fleet continuity, then click **Explore the interactive demo**.
2. **Operations Command Center (`/`, Tab `01 Command center`) — 30 sec**
   - Show the 4 live operational metric cards (`In Progress`, `Awaiting Review`, `Open Corrections`, `Closed Out`), filter across all 6 jobs, and inspect `DEMO-1048 (Public Safety Annex)`.
3. **Technician Execution (`02 Field install`, `Tech` role) — 45 sec**
   - Verify individual cameras & NVR (`CAM-01`..`NVR-01`), click pins on the interactive schematic to confirm coverage zones, complete the 5 installation checks, inspect/attach validated specimen evidence + fullscreen lightbox, enter the field note, and **Submit for PM review**.
   - Show mobile viewport (`390x844`): bottom glass dock, large tap targets, and clean sunlight-high-contrast surface hierarchy.
4. **PM Quality Gate & Correction Loop (`03 PM review`, `PM` role) — 45 sec**
   - Switch role to `PM`, show PM queue badge, inspect all submitted evidence and checklist proofs, and trigger **Request targeted correction** flagging `CAM-02` with feedback.
   - Switch back to `Tech`, show the actionable correction callout, add the resolution update, and resubmit — proving **Round 1, Round 2, and Round 3 stay preserved** in the timeline.
5. **Final Approval, Offline Resilience & Sealed Closeout PDF (`05 Closeout`) — 30 sec**
   - Approve as `PM`, open `Closeout`, inspect the `GTS-XXXXXXXX-XXXXXXXX` integrity digest and **Print / Save as PDF** (clean 2-page PDF with zero orphaned headings).
   - Open **Storage & offline diagnostics**, show IndexedDB v2 metrics, toggle browser offline mode, reload `/`, and confirm full app shell + persisted records load with zero console errors.

---

## 3. Approval Checklist for Production Pilot Authorization

Approval of V2 presentation unlocks the next gated milestone without risking customer data:

- [ ] **UI / Product Approval**: Sign off on Command Center, Technician Install Flow, PM Correction Loop, and Closeout PDF format.
- [ ] **Preview Branch Review**: Merge `v2-field-operations` PR after team code & preview inspection (`main` remains protected until approved).
- [ ] **Phase 2 Backend Activation** (separate authorized step against `soyispnlyjaudagosvcv` — see [BACKEND_ARCHITECTURE.md](BACKEND_ARCHITECTURE.md)):
  - Confirm Supabase Auth (`enable_signup = false`, strict redirect URLs)
  - Review & apply existing SQL migrations + additive V2 schema (`gts_field_devices`, `gts_field_review_decisions`, SHA/device evidence columns)
  - Bootstrap initial admin and configure Vercel production environment variables

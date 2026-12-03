# GTS Field V2

Mobile-first field operations platform built for surveillance installation teams, field technicians, project managers, and operational quality control.

## What Changed in V2

- **Multi-Work-Order Command Center** ([CommandCenter.tsx](components/field-ops/CommandCenter.tsx)): Six independent synthetic work orders (`DEMO-1048`, `DEMO-1052`, `DEMO-1045`, `DEMO-1043`, `DEMO-1039`, `DEMO-1034`) across `work`, `submitted`, `changes-requested`, `approved`, and `closed` states, plus live search, lifecycle filters, and isolated per-job creation.
- **Field Installation & Device Commissioning** ([TechnicianWorkspace.tsx](components/field-ops/TechnicianWorkspace.tsx), [SiteFloorPlan.tsx](components/field-ops/SiteFloorPlan.tsx)): Device-by-device commissioning (camera codes, models, mounts, VLAN/IP channels, cable labels, per-device notes), interactive site floorplan schematic pins, 5-step mandatory verification checklist, coverage/device photo upload, and fullscreen evidence lightbox ([EvidenceLightbox.tsx](components/field-ops/EvidenceLightbox.tsx)).
- **Project Manager Review Desk & Non-Destructive Audit Trail** ([ManagerReviewDesk.tsx](components/field-ops/ManagerReviewDesk.tsx)): Dedicated review queue, mandatory prerequisite enforcement (cannot bypass incomplete checks, unverified devices, missing photo categories, or unapproved site plans), targeted correction flags per device or checklist item, and append-only revision history.
- **Validated Workflow Engine** ([workflow.ts](lib/domain/workflow.ts)): Extracted pure TypeScript state machine rejecting invalid transitions, duplicate submissions (`DUPLICATE_SUBMISSION`), edits on locked/cancelled records, and unauthorized role transitions.
- **Evidence Integrity Validator** ([image-validator.ts](lib/evidence/image-validator.ts)): Magic-byte signature checks (`JPEG`, `PNG`, `WebP`), real image decode verification, dimension bounds (`32px..16,384px`, max `64 MP`), `SHA-256` duplicate prevention, filename/caption sanitization, and quota enforcement (`12 MB` / file, `40 MB` / job, `120 MB` / workspace, `12` photos / job).
- **Offline-First IndexedDB v2 & Scoped PWA Shell** ([idb-store.ts](lib/storage/idb-store.ts), [sw.js](public/sw.js), [StorageDiagnosticsModal.tsx](components/field-ops/StorageDiagnosticsModal.tsx)): Separated `workOrders`, `records`, `blobs`, and `meta` stores in `gts-field-v2`, automatic migration from V1 `gts-field-demo`, serialized async write queue, `QuotaExceededError` handling, `BroadcastChannel` multi-tab sync, JSON workspace export, and scoped offline shell caching for `/`, `/demo`, and `/demo/walkthrough` (excluding auth and API routes).
- **Print/PDF Closeout System** ([CloseoutDocument.tsx](components/field-ops/CloseoutDocument.tsx), [builder.ts](lib/closeout/builder.ts)): Paginated print-safe delivery sheet with `CO-DEMO-...` document ID, deterministic `GTS-XXXXXXXX-XXXXXXXX` integrity digest, verified checks, device schedule, photo manifest with SHA prefixes, full review timeline, and explicit synthetic prototype disclosure.

## Local Development & Verification

```bash
npm install
npm run typecheck
npm test
npm run build
npm run dev
```

Primary prototype routes (local browser IndexedDB, synthetic data only):
- `/` and `/demo`: Full GTS Field V2 operations workspace
- `/demo/walkthrough`: Guided 8-step lifecycle presentation

## Authenticated Team Workspace & Security Boundary

- `/login`, `/auth/callback`, and `/workspace` implement the Supabase SSR team workflow backed by migrations in `supabase/migrations/`.
- Live project `soyispnlyjaudagosvcv` currently has **no applied remote migrations** (`0` tables, `0` storage buckets). Do not connect live customer data until pilot migrations, RLS verification, and admin bootstrap (`supabase/bootstrap-admin.sql`) are explicitly authorized.
- See [docs/BACKEND_ARCHITECTURE.md](docs/BACKEND_ARCHITECTURE.md), [docs/SECURITY_AND_QA_REVIEW.md](docs/SECURITY_AND_QA_REVIEW.md), and [docs/COMPANY_PRESENTATION_BRIEF.md](docs/COMPANY_PRESENTATION_BRIEF.md).

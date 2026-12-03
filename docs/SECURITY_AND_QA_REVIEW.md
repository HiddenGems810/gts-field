# GTS Field V2 — Security, Reliability & QA Audit

## 1. Workflow & Data Integrity Hardening

- **Extracted Pure Workflow State Machine (`lib/domain/workflow.ts`)**:
  - Enforces legal phase transitions (`work -> submitted`, `submitted -> changes-requested | approved`, `changes-requested -> submitted`, `approved -> closed`, `closed -> []`).
  - Blocks duplicate submissions (`DUPLICATE_SUBMISSION`), edits to locked or cancelled records (`LOCKED_RECORD`, `CANCELLED_WORK_ORDER`), and unauthorized role transitions (`UNAUTHORIZED_ROLE`).
  - Enforces mandatory submission & approval gates at the domain layer (5/5 checklist items, all devices verified, coverage + device photos, non-empty field note, and approved site plan when required) so PM approval cannot bypass incomplete work.
  - Preserves every submission, correction request (with targeted device/check IDs), resolution timestamp, and final approval inside `reviewHistory` without overwriting prior rounds.
- **Evidence Validation (`lib/evidence/image-validator.ts`)**:
  - Verifies magic-byte file headers (`JPEG`, `PNG`, `WebP`) in addition to declared MIME types.
  - Executes real browser image decoding (`createImageBitmap` / `Image`) to reject corrupt/truncated binaries and enforces dimension bounds (`32px..16,384px`, max `64 MP`).
  - Computes `SHA-256` checksums to reject duplicate uploads and produce verifiable closeout evidence manifests without exposing raw EXIF/GPS metadata.
  - Sanitizes file names and captions against control characters and unsafe path characters.
  - Enforces per-file (`12 MB`), per-work-order (`40 MB`), per-workspace (`120 MB`), and per-record count (`12`) limits.

## 2. Offline-First & Storage Reliability (`lib/storage/idb-store.ts`, `public/sw.js`)

- **IndexedDB v2 (`gts-field-v2`)**:
  - Separates `workOrders`, `records`, `blobs`, and `meta` object stores so text/checkbox edits do not re-serialize multi-megabyte photo binaries.
  - Automatically migrates legacy `gts-field-demo` (`DEMO-1048`) data on first launch.
  - Uses serialized per-order async write queues plus `pagehide` / `visibilitychange` flushes and blocks UI success announcements until `transaction.oncomplete` resolves.
  - Explicitly detects and surfaces `QuotaExceededError`, `AbortError`, and storage unavailability while preserving in-memory edits.
  - Coordinates concurrent browser tabs via `BroadcastChannel`.
- **Scoped Service Worker (`public/sw.js`) & Security Headers (`next.config.ts`)**:
  - Precaches ONLY public local prototype routes (`/`, `/demo`, `/demo/walkthrough`), brand assets, specimen assets, and same-origin static bundles (`/_next/static/*`).
  - Explicitly excludes `/login`, `/workspace`, `/auth/*`, `/api/*`, non-GET methods, and cross-origin requests (`*.supabase.co`) from caching.
  - Disables background RSC prefetching (`prefetch={false}`) on `/login`, `/workspace`, and `/demo/walkthrough` links inside the offline-capable console so offline reloads produce zero failed background network requests.
  - Ships `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and strict `/sw.js` CSP + `no-store` cache headers.

## 3. Authenticated Workspace Audit Note (`components/team-workspace.tsx`)

- Fixed a React `useEffect` dependency defect in `components/team-workspace.tsx` where `workOrders` was included in the Supabase Realtime channel setup effect, causing repeated subscription teardown/re-creation whenever orders updated.
- Observed that `proxy.ts`, `app/page.tsx`, and `app/login/page.tsx` previously risked issuing `supabase.auth.getClaims()` with no active session cookie (and `app/page.tsx` had `redirect()` inside `try/catch`); extracted `hasSupabaseSessionCookie` into `lib/supabase/config.ts` and moved `redirect("/workspace")` outside `try/catch` so `NEXT_REDIRECT` propagates cleanly while unauthenticated/offline requests bypass spurious auth lookups.

## 4. Known Limitations & Advisories

1. **Local Prototype Boundary**: Client-side role switching (`Tech` / `PM`), IndexedDB storage, simulated messaging, and closeout documents in `/` and `/demo` operate strictly locally on synthetic data and are not live multi-user enterprise auth.
2. **Next.js Security Patch Applied (`next@16.5.0`)**: Upgraded `next` from `16.4.2` to `16.5.0` with `experimental.agentUpgrade: "security"` in `next.config.ts` (`0` npm audit vulnerabilities on install).
3. **Remote Supabase State**: The linked project `soyispnlyjaudagosvcv` currently has no applied migrations, tables, or buckets; `/workspace` remains gated until remote migrations and admin bootstrap are explicitly authorized.
4. **Device Storage Persistence**: Browser-local IndexedDB drafts and blobs remain subject to user/OS browser storage eviction unless `navigator.storage.persist()` is granted by the user's browser.

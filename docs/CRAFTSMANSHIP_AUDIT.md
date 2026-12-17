# GTS OS — Source Code Craftsmanship & Engineering Maturity Audit

**Baseline Commit:** `d9bfddabd6d0fe7415d9dc859fa060dbd877febb`  
**Audit Scope:** Full tracked repository (`app/`, `components/`, `lib/`, `proxy.ts`, `scripts/`, `tests/`, `.github/workflows/`, `package.json`, `supabase/migrations/`).  
**Visual Baseline Preserved:** `351a869` (zero redesigns; zero deployed migration rewrites).

---

## 1. Before-and-After Objective Quality Measurements

| Metric | Before Audit | After Remediation | Enforcement |
|---|---:|---:|---|
| ESLint errors (`app/`, `components/`, `lib/`, `proxy.ts`) | **48** | **0** | `npm run lint` (CI + Sovereign gate) |
| ESLint non-`<img>` warnings (`no-unused-vars`, `exhaustive-deps`, `no-location-assign`) | **23** | **0** | `npm run lint` (CI + Sovereign gate) |
| ESLint `@next/next/no-img-element` warnings (blob/signed URLs) | 26 | 25 | Justified exception (see §4) |
| Knip unused files | **1** | **0** | `npm run knip` (CI + Sovereign gate) |
| Knip unlisted runtime dependencies | **1** (`server-only`) | **0** | `npm run knip` (CI + Sovereign gate) |
| Knip unused exports / types (`ignoreExportsUsedInFile: true`) | **5** | **0** | `npm run knip` (CI + Sovereign gate) |
| Duplicated currency formatters (`money` / `formatMoney`) | **7** | **1** (`lib/format.ts`) | Shared canonical helper |
| `any` type occurrences (`app/`, `components/`, `lib/`) | 0 | 0 | `tsc --noEmit` + `typescript-eslint` |
| `@ts-ignore` / `@ts-expect-error` / `TODO` / `FIXME` / `console.*` | 0 | 0 | `eslint` + `tsc` |
| `npm audit --audit-level=high` vulnerabilities | 0 | 0 | CI + Sovereign gate |
| Sovereign verification gates | 17 | **19** | `scripts/verify-sovereign.mjs` + `sovereign-ci.yml` |

---

## 2. Verified Findings & Executed Corrections

| Severity | Finding | Affected Files | Correction Implemented |
|---|---|---|---|
| **P1 — Security / Abuse Protection** | Google Places autocomplete proxy (`GET /api/places/search`) lacked per-user rate limiting and returned HTTP `200` on auth lookup exceptions. | `app/api/places/search/route.ts` | Added per-user sliding-window rate limiter (`30 req/min` → HTTP `429`) and fail-closed HTTP `401` on session verification errors. |
| **P1 — Dependency Integrity** | `lib/supabase/server.ts` imported `server-only` without declaring it in `package.json` (relied on Next.js transitive resolution). | `package.json`, `package-lock.json` | Declared pinned `server-only@0.0.1` in `dependencies`. |
| **P1 — React 19 Hooks Correctness** | 48 ESLint React 19 errors: `react-hooks/immutability` (3: hoisting order in `FinanceReportsPanel`, outer mutation inside `useMemo` in `ScheduleManpowerPanel`), `react-hooks/purity` (3: `Date.now()`/`Math.random()` during render), `react-hooks/refs` (16: ref read/write and `URL.createObjectURL` during render in `field-console.tsx` and `team-workspace.tsx`), and `react-hooks/set-state-in-effect` (26 across 14 components). | `app/auth/accept-invite/page.tsx`, `app/auth/set-password/page.tsx`, `components/chrome/AuthenticatedHeader.tsx`, `components/field-console.tsx`, `components/gts-os/OsShell.tsx`, `components/omega/*`, `components/site-plan-panel.tsx`, `components/team-messages.tsx`, `components/team-workspace.tsx`, `components/workflow-walkthrough.tsx` | Converted to lazy `useState` initializers, pure `useMemo` reductions, `useEffect` ref/object-URL lifecycle management, derived state (`AddressAutocomplete`), and async/microtask effect patterns. **48 → 0 errors.** |
| **P1 — Missing Static Analysis Gates** | No ESLint or dead-code/dependency hygiene tool configured in `package.json`, `scripts/verify-sovereign.mjs`, or `.github/workflows/sovereign-ci.yml`. | `eslint.config.mjs`, `knip.json`, `package.json`, `scripts/verify-sovereign.mjs`, `.github/workflows/sovereign-ci.yml` | Added pinned `eslint@9.39.5`, `eslint-config-next@16.5.0`, and `knip@6.56.2`; wired `npm run lint` and `npm run knip` as mandatory gates in both local Sovereign verification and GitHub Actions CI. |
| **P2 — Dead Code & Unused Exports** | Dead unreferenced component (`components/demo-workspace.tsx`), 10 unused variables/handlers (`handleLoadProfitability`, `handleUpdateMemberRole`, `teamList`, unused imports), and 5 dead exports (`restoreColorTheme`, `isRecordLocked`, `loadRecord`, `saveRecord`, `ProposalStatus`). | `components/demo-workspace.tsx` (deleted), `components/gts-os/OsShell.tsx`, `components/omega/FinanceReportsPanel.tsx`, `components/omega/SalesOpsPanel.tsx`, `components/team-workspace.tsx`, `lib/color-theme.ts`, `lib/domain/workflow.ts`, `lib/field-state.ts`, `lib/os/finance-engine.ts`, `lib/proposals.ts` | Removed dead component, dead handlers, unused imports, and unused exports. Verified via `npm run knip` (0 issues). |
| **P2 — Duplicated Monetary Formatting** | 7 separate `money()` / `formatMoney()` implementations and 6 repeated dollar-to-cents `Math.round(parseFloat(...) * 100)` expressions across Omega and Pipeline UI panels. | `lib/format.ts` (new), `components/omega/ClientPortalView.tsx`, `CustomerLifecycleModal.tsx`, `CustomerProfilePanel.tsx`, `FinanceReportsPanel.tsx`, `SalesOpsPanel.tsx`, `components/sovereign-pipeline.tsx` | Consolidated into canonical `formatUsdCents` and `parseDollarsToCents` in `lib/format.ts`. |
| **P3 — Client Navigation Consistency** | 3 internal `window.location.assign(...)` calls flagged by `@next/next/no-location-assign-relative-destination`. | `app/auth/set-password/page.tsx`, `components/sovereign-pipeline.tsx`, `components/team-workspace.tsx` | Replaced with Next.js `useRouter().push(...)`. |

---

## 3. Remaining Technical Debt (Tracked for Future Incremental PRs)

1. **Cohesive Component Extraction (Oversized Modules):**
   - `components/sovereign-pipeline.tsx` (2,202 lines): Candidate for extracting the Proposal Upload/Creation modal and Billing/Invoice drawer into dedicated cohesive subcomponents when next modified.
   - `components/omega/SalesOpsPanel.tsx` (1,158 lines) & `components/omega/FinanceReportsPanel.tsx` (851 lines): Candidate for separating tab-specific subpanels (Purchasing/POs, Opportunities, Expenses, Profitability) into focused modules without altering behavior.
   - `app/globals.css` (4,365 lines): Candidate for splitting into domain CSS partials (`tokens.css`, `chrome.css`, `omega.css`, `print.css`) imported from `globals.css`.
2. **Inline `style={{` Consolidation:**
   - `285` inline style occurrences remain across 29 files (highest in `CustomerLifecycleModal.tsx` [66], `ShiftTaskChecklist.tsx` [32], `CustomerProfilePanel.tsx` [31], `TeamAccessPanel.tsx` [25]). Migrate incrementally to canonical design-system utility classes when touching those modals/panels.
3. **Non-Print CSS `!important` Declarations:**
   - 7 non-print/non-accessibility `!important` rules remain in `app/globals.css` (lines 117, 340, 368, 2195, 3838, 3857, 3873). Leave untouched until those legacy selectors are refactored with visual regression diffing.

---

## 4. Justified Exceptions

- **`@next/next/no-img-element` (25 warnings):** Retained as warnings (non-blocking) because these `<img>` elements render ephemeral IndexedDB `blob:` URLs, `data:` previews, or time-limited Supabase signed storage URLs that cannot pass through the static `next/image` optimizer.
- **Print & Accessibility `!important` rules in `app/globals.css` (35 of 42):** Required for `@media print` closeout/invoice sheets, `@media (prefers-reduced-motion: reduce)`, and `[hidden] { display: none !important }`.
- **Deployed Supabase Migrations (`supabase/migrations/`):** 24 production migrations are preserved verbatim; historical migrations are never rewritten for cosmetic reasons.

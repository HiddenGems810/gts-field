# GTS OS — Canonical Master Design System (Master + Overrides)

- **Design Intelligence Engine:** `ui-ux-pro-max` (`.agent/skills/ui-ux-pro-max`, sourced from `nextlevelbuilder/ui-ux-pro-max-skill` @ commit `95b29e8302d4`, MIT License)
- **Visual Direction:** Professional Enterprise Minimalism with controlled information density — calm, mature, purpose-built software for nontechnical field & office teams.
- **Control Baseline:** `Variance: 3` · `Motion: 2` · `Density: 7` (Technician portal override: `Density: 4`; Schedule & Financial tables override: `Density: 8`).

---

## 1. Design Authority Hierarchy (Non-Negotiable)
1. Explicit GTS client requirements (`GTS_OS_Client_Requirements.md` & Connecteam operational recordings).
2. Operational simplicity and nontechnical employee usability.
3. WCAG 2.2 AA accessibility and functional correctness.
4. Approved GTS brand identity (GTS green accent, `Archivo` + `IBM Plex Mono`, both Dark and Light themes).
5. Established Next.js 16 + React 19 + CSS custom-property architecture (no parallel UI libraries).
6. `ui-ux-pro-max` search recommendations (filtered through priorities 1–5; e.g., reject generic navy/blue palette or font swaps that conflict with GTS brand identity).

---

## 2. Canonical Semantic Tokens (`app/globals.css`)

| Token Role | Dark Theme | Light Theme | Usage |
|---|---|---|---|
| Canvas Background | `--light-paper` (`#050805`) | `#f5f7f4` | Primary page canvas |
| Surface / Card | `--light-panel` (`#090d09`) | `#ffffff` | Cards, forms, tables, popovers |
| Raised Surface | `--light-raised` (`#101610`) | `#eef2ed` | Hover states, table headers |
| Primary Text | `--light-ink` (`#f2f5f0`) | `#0f1710` | Headings, values, active labels (≥ 7:1 contrast) |
| Secondary / Muted Text | `--light-muted` (`#9aa69b`) | `#4b584d` | Supporting metadata (≥ 4.5:1 AA) |
| Border Subtle | `--light-line` (`#1c231d`) | `#d8e0d8` | Dividers, grid cells |
| Brand Accent | `--light-green` (`#7ae568`) | `#1f6e27` | Active state, primary actions, badges |
| Brand Wash | `--light-green-wash` (`#142a17`) | `#e4f3e5` | Active nav pill, primary action card |
| Destructive / Alert | `#e57373` | `#b42318` | Overallocated, running late, sign out, delete |

### Scheduling Status Palette
- **Green (`is-green`):** Primary project / confirmed shift (`#67c45a`).
- **Amber (`is-amber`):** High utilization (≥ 85%) or secondary project (`#d9a036`).
- **Plum (`is-plum`):** Distinct multi-crew job differentiation (`#b45ba2`).
- **Blue (`is-blue`):** Service calls / maintenance (`#4d8ce0`).
- **Coral (`is-coral`):** Overallocated (`> 100%`), running late, or needs clock-out (`#d96452`).
- **Neutral (`is-pto`):** Approved Time Off / unassigned (`#8b978c`).
- **Dashed Border (`is-tentative`):** Draft / tentative hold shift.

---

## 3. Typography, Spacing & Accessibility Rules
- **Typefaces:** `Archivo` (`--display`, `--sans`) for UI & headings (`letter-spacing: -0.015em`, `line-height: 1.18`, `text-wrap: balance` — never tighter than `-0.02em`); `IBM Plex Mono` (`--mono`) with `font-variant-numeric: tabular-nums` for hours, money, job codes, and badge counts.
- **Body & Micro-Label Floor (WCAG 1.4.12):** Body copy `14px` with `line-height: 1.6` and `max-inline-size: 65ch`; uppercase kickers/counters `>= 10px` (`letter-spacing: 0.08em–0.11em`); schedule cells allow natural text wrapping (`white-space: normal`) inside `min-width: 168px` weekly columns so zero text truncates with ellipsis.
- **Sticky Header Focus Safety (WCAG 2.2 AA 2.4.11):** `html { scroll-padding-top: 84px; }` prevents keyboard focus from scrolling under the `68px` sticky `AuthenticatedHeader`.
- **Skip Link:** Every authenticated route renders an accessible `.gts-skip-link` targeting `#gts-main-content`.
- **Focus Indicators:** `2px solid var(--light-green-line, #67c45a); outline-offset: 2px;` on every interactive control, modal button, and menu item.
- **Touch Targets:** Minimum `44 × 44px` on mobile controls (`<= 767px`) and technician field buttons.
- **Reduced Motion:** Respect `@media (prefers-reduced-motion: reduce)` across all transitions.

---

## 4. Visual Anti-Patterns (Strictly Prohibited)
- Generic AI purple/pink gradients, decorative glowing borders, or excessive glassmorphism.
- Emoji characters used as UI icons (use clean crisp SVGs or typographic symbols).
- Oversized marketing hero blocks inside authenticated operational workspaces.
- Shrinking text below `11px` to cram multi-week calendars onto a single non-scrolling row.
- Displaying artificial `100%` profit margins when zero job costs are recorded.
- Horizontal document overflow (`scrollWidth > innerWidth`) at any viewport from `320px` to `3440px`.

---

## 5. Page-Specific Overrides
- [Schedule & Long-Range Manpower](./pages/schedule.md)
- [Mobile Technician Portal](./pages/technician.md)

---

## Enterprise Visual Maturity Standard (Industrial Minimalism)
- **Corner Radii:** `--radius-sm: 4px` (badges, pills, inputs, table cells), `--radius-md: 6px` (buttons, cards, forms, panels), `--radius-lg: 8px` (slide-over drawers, modals). Never use oversized `16px+` bubbly radii on operational workspace panels.
- **Containment Discipline:** Prefer 1px hairline dividers (`var(--line)`), flush architectural borders, and clean typographic hierarchy over nested card-inside-card containers or decorative background tints.
- **Color Restraint:** Neutral graphite/obsidian dark surfaces (`--paper`, `--panel`) and crisp architectural light surfaces; reserve GTS green (`--green`, `--lime`) strictly for primary CTAs, active selections, and positive operational statuses.
- **Numerical Precision:** All currency, hours, utilization percentages, and counts use `font-variant-numeric: tabular-nums` and right-aligned ledger placement.
- **Command Center Density:** Homepage prioritizes live operational pulse, pending approvals, and active work ledgers over equally weighted shortcut card grids.

---

## Approved Workspace Layout Variants, Design Freeze & Visual Regression Baseline
- **Approved Visual Baseline:** Commit `351a869638e52a9e614c39cf1a8d984f26e92df7` (`main`, verified live across `320px–1920px` in Dark & Light themes). **Status: DESIGN FREEZE — Maintenance Mode.**
- **Maintenance Mode Rules:**
  - Do not initiate unsolicited redesigns; protect the established industrial enterprise aesthetic, tokens, typography, and GTS identity.
  - Prioritize functional correctness before visual novelty, client-driven improvements before speculative features, existing design-system patterns before new component patterns, and root-cause CSS fixes before overrides.
  - Require actual rendered browser evidence before approving visual changes; preserve deterministic visual regression checks using synthetic records.
- **Canonical Workspace Layout Variants (`components/sovereign-pipeline.tsx`):**
  - **`.hub-shell--standard` (`1080px`):** Home Command Center, Proposals, Customers, Jobs, Service, **Sales & Ops**, and Team & Roles.
  - **`.hub-shell--ledger` (`1180px`):** Finance and Billing workspaces with dense numerical ledgers.
  - **`.hub-shell--wide-calendar` (`1360px` outer / `1320px` inner stack at `>= 1280px`):** Master Schedule & Long-Range Manpower Calendar (`1W`–`10W` grids).
  - **Mobile Field (`/workspace`):** Single-column mobile-first workflow with `>= 44×44px` touch targets and `>= 11px` readable KPI labels.
- **CSS Specificity & `!important` Policy:**
  - The consolidated GTS OS design system section (`app/globals.css` lines `4161+`) and all new workspace/component styles enforce **zero `!important`** and **zero `:has()` layout hacks** — layout variants and `40px` form-control parity are governed strictly by explicit variant classes and cascade order.
  - **Legacy Inventory (Reconciled):** `24` legacy `!important` declarations remain in older pre-consolidation blocks of `app/globals.css` — predominantly intentional `@media print` (13), `@media (prefers-reduced-motion: reduce)` (2), `[hidden]` (1), and legacy screen rules (`.stage-current`, `.closeout-sheet`, `.os-checkbox-row`, and 3 legacy `.proposal-tech-select` / `.proposal-action-bar` width rules at lines `3838`, `3857`, `3873`). Do not add new `!important` rules; retire legacy screen `!important` rules at their root cause whenever those legacy blocks are touched.
- **Deterministic Visual Regression Gate:** Enforced using synthetic records across `320px–3440px` dark/light in `tests/browser-smoke.test.mjs`, `tests/responsive-header.test.mjs`, `tests/omega-6role-browser-e2e.mjs`, and `scripts/verify-sovereign.mjs`. Future changes that reintroduce bubbly radii (`> 8px` on cards), nested card soup, unstyled native file inputs, or horizontal overflow are rejected.

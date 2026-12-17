<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Product boundaries

- This project is a local prototype with synthetic work data. Do not describe its client-side role switch, IndexedDB record, submission, PM decision, or closeout as a live service.
- Keep photos and notes in the local browser unless an explicitly authorized backend and access-control design is added.
- Preserve the field workflow: installation checklist, required evidence, field note, PM review, correction loop, approval, then closeout.
- Keep mobile behavior intentionally designed and keyboard use, visible focus, and reduced motion supported.
- Prefer existing dependencies and native browser features; AXIOM is a reference only and must not be edited from this project.

## GTS Sovereign — Enterprise 100 Governance

- Follow the persistent quality standard, non-negotiable release gates, and production protection boundaries documented in `docs/ENTERPRISE_100_PROTOCOL.md`.
- Maintain objective verification evidence, rubric scores, executed commands, and next tasks in `docs/GTS_SOVEREIGN_READINESS.md`.
- Do not claim production readiness, security enforcement, or migration compatibility without executed verification evidence.
- Never merge to `main`, alter remote production Supabase (`soyispnlyjaudagosvcv`), modify production auth settings, or activate live accounting/payroll integrations without explicit owner authorization.

## UI/UX Pro Max Design Intelligence

- The `ui-ux-pro-max` skill is installed locally at `.agent/skills/ui-ux-pro-max` (`nextlevelbuilder/ui-ux-pro-max-skill` @ `95b29e8302d4`, MIT).
- Consult `design-system/MASTER.md` (and applicable `design-system/pages/*.md` overrides) and run targeted `.agent/skills/ui-ux-pro-max/scripts/search.py` queries before material frontend design, component architecture, responsive corrections, or accessibility audits. Do not invoke it for unrelated backend or infrastructure work.
- Follow the GTS Design Authority Hierarchy in `design-system/MASTER.md`: Client requirements → Operational simplicity → WCAG 2.2 AA accessibility → Approved GTS branding → Existing architecture → Skill recommendations. Never adopt conflicting palettes, fonts, or unapproved UI libraries blindly.

## Source Code Craftsmanship & Engineering Maturity Standard

- **Objective Quality Gates:** Every change must pass `npm run typecheck`, `npm run lint` (ESLint 9 + `eslint-config-next/core-web-vitals` + `typescript` + React 19 Hooks + JSX A11y), `npm run knip` (unused files, exports, and dependencies), and `npm run verify:sovereign` before merge.
- **No Low-Quality Patterns:** Do not introduce `any`, TypeScript suppressions, `console.log` in application code, dead exports/files, duplicated currency/domain helpers (use `lib/format.ts` for integer-cent USD formatting and parsing), or synchronous `setState`/ref mutations inside React render or `useEffect`.
- **Documentation Discipline:** Comments explain *why* (business invariants, security boundaries, financial rules, compatibility constraints) — never narrate obvious code or include promotional filler.
- **Backend & Migration Discipline:** Never rewrite deployed migrations (`supabase/migrations/`); use additive migrations for schema/RPC corrections. Validate inputs, enforce authorization and rate limits on API routes, and preserve QuickBooks as the accounting authority.
- **Controlled Evolution:** Prefer cohesive extractions over arbitrary file splitting, preserve the approved GTS visual baseline (`351a869`), and record baseline exceptions in `docs/CRAFTSMANSHIP_AUDIT.md`.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

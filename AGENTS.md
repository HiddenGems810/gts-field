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

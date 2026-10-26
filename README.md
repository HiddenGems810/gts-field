# GTS Field

Mobile-first field operations for surveillance installation, project review and closeout.

## Local setup

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env.local` and set the project's URL and publishable key.
3. Start a local Supabase stack with Docker, then apply the migration using `npx supabase start` and `npx supabase db reset`.
4. Add the first administrator as an Auth user and run the completed `supabase/bootstrap-admin.sql` in the local SQL editor.
5. Run `npm run dev` and sign in through `/login`.

The browser uses only the Supabase publishable key. Row level security and database workflow triggers enforce team access. Do not add a secret key to `NEXT_PUBLIC_*` variables or browser code.

## Team access

Sign-in is invite only and calls Supabase Auth with `shouldCreateUser: false`. The project manager can record an invitation and assign a work order to an active technician. The first Supabase Auth account still has to be provisioned by an administrator; this prototype does not send Auth invitations itself.

Before any pilot, turn off public sign-ups in the Supabase Auth settings, set the production redirect allow-list to the exact approved app URLs, add the first administrator using the bootstrap template, and verify the resulting RLS and Storage policies in a non-production Supabase environment.

## Drafts and sync

Technician drafts are saved in IndexedDB for the signed-in user and work order. When online, the app syncs to Postgres and uploads evidence to a private Storage bucket. Realtime notifications refresh active records, with a 20-second refresh as a recovery path. Updates use a record version check so concurrent edits are surfaced rather than silently overwritten. Unsynced drafts and photos stay in the current browser profile; use managed devices and clear local browser data after device handoff.

The photo limits are 12 MB per image and 40 MB total per record, with JPEG, PNG and WebP accepted. Evidence links are signed and expire after one hour.

## Site plans

Project managers add a plan from the selected work order after creating the assignment. They upload a PDF, JPEG, PNG or WebP drawing (up to 25 MB), label its revision, then approve it. Approval makes that revision current and marks the previous one superseded while retaining its history. Work orders can be marked as requiring an approved plan; technicians cannot start those jobs until a revision is approved. The technician's submission records the revision used, and the closeout snapshot retains its file name, revision and approval time. Plans stay in a private Storage bucket and open through one-hour signed links; viewing them requires a connection.

## Workflow and audit

Technicians complete the installation checks, attach coverage and device photos, write a field note and submit. Project managers can request a correction with a required note, approve a submission and generate an immutable closeout snapshot. Record transitions, work-order changes, plan uploads and approvals, invitations, team membership changes and evidence metadata changes are written to an append-only audit table. The closeout download is a JSON snapshot in this MVP.

## Current project boundary

The Supabase CLI in this checkout is not linked to a project, so the remote schema, migration state, and Auth signup setting are not verified here. Migrations in this repository have not been applied remotely; review and apply them in a dedicated pilot project before using the team workspace. The local Supabase config disables signup. Verify the remote Auth signup setting before a pilot.

The `/demo` route uses synthetic browser-local data. It is separate from the authenticated team workflow.

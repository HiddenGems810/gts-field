# GTS OS — Controlled Employee Pilot & Commercial Handoff Kit

- **Live Testing URL:** `https://gts-field-one.vercel.app/`
- **Database Project:** `soyispnlyjaudagosvcv` (`13` migrations applied & verified)
- **Accounting Authority:** QuickBooks (`gl_production_enabled = false`)

---

## 1. Controlled 6-Person Employee Pilot Plan
Run a 5-day controlled pilot with synthetic/practice jobs before migrating live customer contracts:

| Pilot Role | Count | Primary Tasks to Test (Unassisted) | Measurable Acceptance Criterion |
|---|---:|---|---|
| **Executive / Owner** | 1 | Sign in → view Business Hub Home → check 10-Week Manpower Forecast → inspect Executive Profitability → review National Account (60-site) summary. | Recognizes screen purpose within 5 seconds; completes all 4 checks unassisted. |
| **Office / Account Mgr** | 1 | Add a customer → bulk-import 5 test locations → upload a sample Proposal PDF → record client approval → convert to Project. | Zero duplicate customers created; PDF downloads cleanly via private signed link. |
| **Project / Service Mgr** | 1 | Open Master Schedule (`1W` & `10W`) → assign 2 technicians to a job → approve a Time-Off request → dispatch 1 Service Call (`SVC-YYYY-XXXX`) → review submitted field job. | Crew sees assignment immediately; PTO conflict flagged automatically. |
| **Field Technicians** | 2 | Sign in on mobile phone → view `My Schedule` → tap `Clock In` → complete job checklist + photo → submit `Daily Job Report` with signature → tap `Clock Out` → request Time Off. | Completes full shift on mobile without calling office; sees **zero** pricing/profitability screens. |
| **Accounting / Billing** | 1 | Open `Billing` → prepare 50% Deposit Invoice → verify Final Invoice is blocked until PM approves work → record partial & full payment in `Finance` → export Executive CSV. | Overpayment rejected; CSV opens cleanly in Excel with zero formula issues. |

*(Record actual employee feedback separately in [EMPLOYEE_USABILITY_TEST_SCRIPT.md](./EMPLOYEE_USABILITY_TEST_SCRIPT.md) — never mix automated test passes with human usability sign-off.)*

---

## 2. Quick-Start Guides

### Administrator Onboarding (5 Minutes)
1. Sign in at `https://gts-field-one.vercel.app/login` (redirects automatically to the **Business Hub**).
2. Open **Sales & Ops → Team & Roles** to verify each employee's role (`Admin`, `Account Manager`, `Project Manager`, `Service Manager`, `Billing / Accounting`, `Field Technician`) or deactivate departing staff.
3. Open **Customers** to add single-location clients or use **Bulk Import (CSV)** inside any National Account profile to load 60+ locations in one batch.
4. Open **Proposals → Upload Proposal PDF** to register existing client proposals without re-typing line items.

### Technician Quick-Start (2 Minutes on Mobile)
1. Open `https://gts-field-one.vercel.app/login` on your phone and tap **Add to Home Screen**.
2. Use the 5 bottom/top tabs: **My Jobs**, **My Schedule**, **Clock In / Out**, **Daily Report**, and **Time Off**.
3. Tap **Clock In** when starting work on site, submit your signed **Daily Report** before leaving, and tap **Clock Out**.

---

## 3. Production Infrastructure & Security Checklist (Before Live Contracts)
- **Supabase Pro Plan (`DEC-07`):** Enable automated daily backups, Point-in-Time Recovery (PITR), and **Leaked-Password Protection** (Auth → Settings).
- **Private Storage Recovery:** Replicate `gts-field-evidence`, `gts-proposals`, and `gts-project-docs` buckets under scheduled backup policy (JSON row snapshots alone are NOT comprehensive recovery).
- **Custom SMTP (`DEC-05`):** Configure GTS Microsoft 365 / Google Workspace SMTP in Supabase Auth Settings to remove the Free-tier 2 emails/hr cap.
- **MFA & Ownership:** Enable MFA on GTS owner Supabase, Vercel, and GitHub accounts; transfer billing ownership to GTS corporate accounts.
- **Security Hardening Verified (`20261212120000_omega_security_hardening.sql`):**
  - `public.rls_auto_enable()` locked down (`public`/`anon`/`authenticated` execute revoked).
  - All 23 `public.gts_*` `SECURITY DEFINER` RPCs verified: `anon` execute revoked, `search_path = ''` pinned, explicit role & organization guards enforced.

---

## 4. Data Migration & Production Recovery Runbook
- **Connecteam Cutover:** Export active employee roster & upcoming 10-week schedule → import into GTS OS → run 1 parallel week before retiring Connecteam.
- **QuickBooks Cutover:** Keep QuickBooks as sole GL authority (`gl_production_enabled = false`); reconcile weekly using GTS OS Executive CSV exports.
- **Recovery Procedure:** Never run `supabase db reset` on production. Roll forward via tested additive migrations or restore from Supabase Pro PITR snapshot (`scripts/rehearse-restore.mjs` verifies clean local restoration).

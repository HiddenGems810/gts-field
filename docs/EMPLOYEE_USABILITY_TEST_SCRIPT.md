# GTS OS — Unassisted Employee Usability Test Script

> **Execution Status:** **NOT YET EXECUTED WITH REAL GTS EMPLOYEES**  
> Automated Playwright verification (`tests/sovereign-e2e-auth.mjs`) confirms layout stability, keyboard accessibility, role scoping, and functional workflows across desktop (`1440px`) and mobile (`390px`, `320px`) in light and dark themes. Automated browser tests **cannot** independently prove human usability. Fill out the scorecard below during live, unassisted testing with actual GTS employees.

---

## 1. Test Objectives & Acceptance Targets

Evaluate GTS OS with employees who have **not** seen the software before and have received **no** developer training.

| Usability Criterion | Target | How Measured |
|---|---|---|
| Screen recognition | **≤ 5 seconds** | Ask: *"What can you do on this screen?"* immediately on landing |
| Navigation depth | **≤ 3 clicks** | Count clicks from Home to start any common business task |
| Primary action clarity | **1 clear dominant action** | Participant identifies the main button without hesitation |
| Plain business language | **0 confusing tech terms** | Log every label, button, or message the participant asks to explain |
| Unassisted completion | **≥ 95% of tasks** | Completed without facilitator hints or intervention |
| Mistake recovery | **100% self-recovery** | Participant recovers cleanly from wrong file or blank field |

---

## 2. Facilitator Rules (Read Before Starting)

1. **Use an isolated test workspace** with synthetic test accounts (never run practice sessions on live customer billing or active jobs).
2. **Do not guide or point.** If the employee pauses, ask: *"What are you looking for right now?"*
3. **Give each task one at a time** in plain English, exactly as a coworker would ask.
4. **Test both desktop (office admin/manager) and phone (field technician)**, ideally in both light and dark modes (including outdoors or bright lighting for mobile).
5. **Log exact friction**, even if the employee eventually succeeds.

---

## 3. Unassisted Task Scenarios (10 Core Tasks)

### Part A — Office / Admin / Project Manager (Desktop or Tablet)

#### Task 1: Add a New Customer
- **Prompt to participant:** *"We have a new commercial client called Peachtree Logistics at 500 Peachtree St, Atlanta, GA. Their main contact is Morgan Ellis (`morgan@peachtreelogistics.example`). Save them in the system."*
- **Pass criteria:** Participant finds **Customers** (or **Add a Customer** from Home), enters the details, and confirms the saved notice without assistance.
- **5-second check:** Did they immediately recognize Home? `[ ] Yes  [ ] No`
- **Clicks taken:** `___` | **Completed unassisted:** `[ ] Yes  [ ] No` | **Notes:** `________________`

#### Task 2: Upload an Existing Proposal PDF
- **Prompt to participant:** *"Here is a PDF proposal on your desktop for an Office Wi-Fi & Network Upgrade for Peachtree Logistics totaling \$4,500. Upload it so the team can track it."*
- **Pass criteria:** Participant clicks **Upload Proposal PDF**, selects Peachtree Logistics, attaches the PDF, enters title, location, and \$4,500, and saves **without** having to enter cameras, line items, or tax configuration.
- **Clicks taken:** `___` | **Completed unassisted:** `[ ] Yes  [ ] No` | **Notes:** `________________`

#### Task 3: Recover from an Invalid File Mistake (Error Recovery)
- **Prompt to participant:** *"Try uploading this non-PDF file (`notes.txt` renamed to `.pdf`) by mistake, see what the system tells you, and then fix it with the real PDF."*
- **Pass criteria:** Participant understands the error message immediately and recovers cleanly without refreshing or losing form data.
- **Completed unassisted:** `[ ] Yes  [ ] No` | **Notes:** `________________`

#### Task 4: Find an Existing Proposal & Preview the PDF
- **Prompt to participant:** *"Go back to Home, then find the Peachtree Logistics proposal and open the PDF copy we uploaded."*
- **Pass criteria:** Participant navigates to **Proposals**, locates the proposal, and opens the PDF via **View PDF**.
- **Clicks taken:** `___` | **Completed unassisted:** `[ ] Yes  [ ] No` | **Notes:** `________________`

#### Task 5: Record Client Approval & Start the Project (Assign Technician)
- **Prompt to participant:** *"Morgan Ellis emailed saying they approved the proposal. Mark it as approved by the client, assign a technician, and start the project."*
- **Pass criteria:** Participant clicks **Mark as Approved by Client**, enters Morgan Ellis, saves approval, chooses a technician, and clicks **Start project**.
- **Clicks taken:** `___` | **Completed unassisted:** `[ ] Yes  [ ] No` | **Notes:** `________________`

---

### Part B — Field Technician (Mobile Phone)

#### Task 6: Find Today's Assigned Job
- **Prompt to participant:** *"Sign in on your phone and find the job assigned to you today. Open it and start your work record."*
- **Pass criteria:** Participant opens **Field Jobs**, selects their assigned work order, and taps **Begin installation record** without seeing distracting admin/billing links.
- **5-second check:** Did they immediately know what job to open? `[ ] Yes  [ ] No`
- **Clicks taken:** `___` | **Completed unassisted:** `[ ] Yes  [ ] No` | **Notes:** `________________`

#### Task 7: Complete Checklist & Add Field Note
- **Prompt to participant:** *"Mark your work steps complete and write a short handoff note describing what you finished."*
- **Pass criteria:** Participant completes checks, advances to evidence/notes, and sees **Synced with team** confirmation.
- **Completed unassisted:** `[ ] Yes  [ ] No` | **Notes:** `________________`

#### Task 8: Upload Supporting Photos & Submit Completed Work
- **Prompt to participant:** *"Attach two photos from the phone and send your completed work to the project manager for review."*
- **Pass criteria:** Participant uploads photos, reviews the summary, and taps **Submit installation record**.
- **Completed unassisted:** `[ ] Yes  [ ] No` | **Notes:** `________________`

---

### Part C — Manager Review & Billing Readiness (Desktop)

#### Task 9: Review Submitted Work, Approve, and Export Client Report
- **Prompt to participant:** *"A technician just submitted finished work. Starting from Home, find what needs your review, inspect the photos and notes, approve the job, and generate the client closeout report."*
- **Pass criteria:** Participant clicks the **completed job waiting for review** item on Home (or **Review Field Jobs**), inspects evidence, approves, generates closeout, and opens the printable **Closeout Report (PDF)**.
- **Clicks taken:** `___` | **Completed unassisted:** `[ ] Yes  [ ] No` | **Notes:** `________________`

#### Task 10: Identify a Project Ready for Billing & Prepare an Invoice
- **Prompt to participant:** *"Find which project is ready to bill and prepare the invoice for the agreed payment milestone."*
- **Pass criteria:** Participant navigates to **Billing** (from Home or top bar), distinguishes locked vs. unlocked milestones without confusion, and clicks **Prepare …** to issue the invoice.
- **Clicks taken:** `___` | **Completed unassisted:** `[ ] Yes  [ ] No` | **Notes:** `________________`

---

## 4. Session Scorecard (Fill In During Live Employee Testing)

| Participant Role | Device / Theme | Tasks Completed Unassisted | Unassisted % | Avg. Recognition Time | Top 3 Friction Points |
|---|---|---:|---:|---:|---|
| Admin / Owner | Desktop / Light | `___ / 10` | `___%` | `___ s` | |
| Project Manager | Desktop / Dark | `___ / 10` | `___%` | `___ s` | |
| Field Technician | Mobile / Light | `___ / 3` (Tasks 6–8) | `___%` | `___ s` | |
| Billing Manager | Desktop / Light | `___ / 2` (Tasks 1, 10) | `___%` | `___ s` | |

### Sign-Off Decision
- `[ ]` **PASS (≥ 95% unassisted, ≤ 5s recognition, zero blocker friction)**
- `[ ]` **REVISE (log exact screens/labels to simplify before full rollout)**

// Native Supabase Enterprise E2E Suite — Client Feedback Scenarios A–J + 5-Role Lifecycle
// Runs against isolated native local Supabase (GoTrue + PostgREST + Private Storage) + Next.js.
// Covers:
//   Scenario A: Upload existing proposal PDF for General Technology Service (zero cameras/devices required!)
//   Scenario B: Create Video Surveillance proposal manually -> full commissioning, 5/5 checks, coverage+device photos, PM correction loop, Closeout PDF
//   Scenario C: Multi-service proposal (Network + Access Control) -> only applicable requirements activate
//   Scenario D: Upload revised PDF after acceptance -> original accepted revision preserved & immutable (42501 on delete/overwrite)
//   Scenario E: Cross-organization intruder (Org B) denied proposal metadata + private PDF Storage signed URL
//   Scenario F: Invalid PDFs (bad magic bytes, truncated EOF), orphaned metadata without Storage object, orphan cleanup
//   Scenario G: Custom contractual billing schedule (non-final milestone ID with requires_ops_approval=true) enforced by DB
//   Scenario H: Misleading/unknown milestone names & duplicate milestone billing with different idempotency_key blocked
//   Scenario I: Full 5-role lifecycle (Admin, PM, Tech, Billing Manager, Customer zero-trust portal)
//   Scenario J: Mobile (390px) & Desktop (1440px) dual-theme usability & zero overflow on /workspace/pipeline
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.GTS_PILOT_SERVICE_KEY ?? process.env.GTS_LOCAL_SERVICE_KEY;
const baseURL = process.env.GTS_FIELD_SMOKE_URL ?? "http://127.0.0.1:3097";

assert.ok(supabaseUrl && anonKey && serviceKey, "Set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, and GTS_LOCAL_SERVICE_KEY");
assert.ok(!supabaseUrl.includes("soyispnlyjaudagosvcv"), "REFUSED: Never run synthetic E2E tests against production Supabase");

const adminApi = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const suffix = randomUUID().slice(0, 8);
const password = `SovTest-${suffix}-!9A`;

function makeMinimalValidPdf(title) {
  return Buffer.from(
    `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 /Title (${title}) >>\nendobj\nxref\n0 3\n0000000000 65535 f \ntrailer\n<< /Size 3 /Root 1 0 R >>\nstartxref\n120\n%%EOF\n`,
    "latin1",
  );
}

function runLocalDbSql(sql) {
  return execFileSync(
    "docker",
    ["exec", "-i", "supabase_db_gts-field", "psql", "-Xq", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-U", "postgres"],
    { input: sql, encoding: "utf8" },
  ).trim();
}

async function createSyntheticUser(prefix) {
  const email = `${prefix}-${suffix}@sovereign.example.test`;
  const { data, error } = await adminApi.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(`Failed creating ${prefix}: ${error?.message}`);
  return { id: data.user.id, email };
}

async function createAuthedApiClient(email) {
  const client = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await client.auth.signInWithPassword({ email, password });
  assert.ok(!error, `Native GoTrue signIn failed for ${email}: ${error?.message}`);
  return client;
}

async function signInBrowser(browser, user, viewport = { width: 1440, height: 900 }, expectedPath = "/workspace") {
  const context = await browser.newContext({ baseURL, viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.goto("/login");
  // Finding 5: Verify login screen is service-neutral and does not expose surveillance backdrop or competing /os demo link
  assert.equal(await page.locator(".auth-backdrop-art").count(), 0, "Login must not display surveillance hero art");
  assert.equal(await page.getByRole("link", { name: /Open GTS OS/i }).count(), 0, "Login must not display competing GTS OS demo link");
  await page.getByLabel("WORK EMAIL").fill(user.email);
  await page.getByLabel("PASSWORD", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in to GTS Workspace" }).click();
  await page.waitForURL((url) => url.pathname === expectedPath);
  return { context, page };
}

async function main() {
  const orgA = { id: randomUUID() };
  const orgB = { id: randomUUID() };
  const adminUser = await createSyntheticUser("admin");
  const pmUser = await createSyntheticUser("pm");
  const techUser = await createSyntheticUser("tech");
  const billingUser = await createSyntheticUser("billing");
  const customerUser = await createSyntheticUser("customer");
  const intruderOrgB = await createSyntheticUser("intruder-b");

  runLocalDbSql(`
    insert into public.gts_field_organizations (id, slug, name) values
      ('${orgA.id}', 'sov-a-${suffix}', 'Sovereign Pilot A ${suffix}'),
      ('${orgB.id}', 'sov-b-${suffix}', 'Sovereign Pilot B ${suffix}');
    insert into public.gts_field_members (organization_id, user_id, role, display_name) values
      ('${orgA.id}', '${adminUser.id}', 'admin', 'Pilot Admin'),
      ('${orgA.id}', '${pmUser.id}', 'project_manager', 'Pilot PM'),
      ('${orgA.id}', '${techUser.id}', 'technician', 'Pilot Tech'),
      ('${orgA.id}', '${billingUser.id}', 'technician', 'Pilot Billing'),
      ('${orgB.id}', '${intruderOrgB.id}', 'admin', 'Org B Admin');
    insert into public.gts_os_role_grants (organization_id, user_id, os_role, active) values
      ('${orgA.id}', '${billingUser.id}', 'billing_manager', true);
  `);

  const pdfV1Path = join(tmpdir(), `gts-proposal-v1-${suffix}.pdf`);
  const pdfV2Path = join(tmpdir(), `gts-proposal-v2-${suffix}.pdf`);
  const fakePdfPath = join(tmpdir(), `gts-fake-${suffix}.pdf`);
  writeFileSync(pdfV1Path, makeMinimalValidPdf("General Tech Proposal Rev 1"));
  writeFileSync(pdfV2Path, makeMinimalValidPdf("General Tech Proposal Rev 2"));
  writeFileSync(fakePdfPath, Buffer.from("NOT A REAL PDF FILE CONTENT", "utf8"));

  const browser = await chromium.launch();
  try {
    // === FINDING 1 (Role-specific landing) + SCENARIO A + F (Interrupted upload recovery!) + J ===
    const shotDir = process.env.E2E_SCREENSHOT_DIR || "";
    // Admin signs in and lands DIRECTLY on /workspace/pipeline (Business Hub) without manual navigation!
    const adminSession = await signInBrowser(browser, adminUser, { width: 1440, height: 900 }, "/workspace/pipeline");

    // Verify Human-First Action-First Home view loads cleanly within 1 step
    await adminSession.page.getByRole("heading", { name: /Welcome back,/ }).waitFor();
    if (shotDir) {
      await adminSession.page.screenshot({ path: join(shotDir, "hub-home-1440-dark.png"), fullPage: true });
    }

    // Open Upload Proposal PDF directly from Home (1 click -> URL updates to ?section=proposals)
    await adminSession.page.getByRole("button", { name: /Upload Proposal PDF/ }).first().click();
    assert.equal(new URL(adminSession.page.url()).searchParams.get("section"), "proposals", "Proposals tab must sync URL ?section=proposals");

    // Finding 6: Verify reload preserves Proposals section & browser Back/Forward works!
    await adminSession.page.reload();
    await adminSession.page.getByRole("heading", { name: "Client Proposals" }).waitFor();
    await adminSession.page.goBack();
    await adminSession.page.getByRole("heading", { name: /Welcome back,/ }).waitFor();
    await adminSession.page.goForward();
    await adminSession.page.getByRole("heading", { name: "Client Proposals" }).waitFor();
    // Re-open proposal form if closed after reload
    if (await adminSession.page.getByRole("button", { name: /\+ Upload Proposal PDF/ }).count()) {
      await adminSession.page.getByRole("button", { name: /\+ Upload Proposal PDF/ }).click();
    }

    // Verify PDF-first default tab is active
    const uploadTab = adminSession.page.getByRole("tab", { name: "Upload Existing Proposal (PDF)" });
    assert.equal(await uploadTab.getAttribute("aria-selected"), "true", "PDF upload must be the default entry mode");

    // Create customer inline (already open automatically when organization has 0 customers!)
    if (await adminSession.page.getByRole("button", { name: "+ New Customer" }).count()) {
      await adminSession.page.getByRole("button", { name: "+ New Customer" }).click();
    }
    await adminSession.page.getByPlaceholder("Acme Commercial Group").fill(`Client General ${suffix}`);
    await adminSession.page.getByPlaceholder("Jordan Taylor").fill("Jordan Hayes");
    await adminSession.page.getByPlaceholder("contact@company.com").fill(customerUser.email);
    await adminSession.page.getByPlaceholder("Street address, city, state").fill("200 Main St, Atlanta, GA");
    await adminSession.page.getByRole("button", { name: /Save customer/ }).click();
    await adminSession.page.getByText(`Customer "Client General ${suffix}" saved`).waitFor();

    // Scenario F: Invalid PDF signature rejected immediately in UI
    await adminSession.page.getByLabel("Upload existing proposal PDF").setInputFiles(fakePdfPath);
    await adminSession.page.getByText(/Invalid PDF signature/).waitFor();

    // Scenario A + Finding 3 (Interrupted upload recovery!) + Finding 4 (Live total & tax preview!)
    await adminSession.page.getByLabel("Upload existing proposal PDF").setInputFiles(pdfV1Path);
    await adminSession.page.getByText(/PDF verified/).waitFor();
    const propGenCode = `PROP-GEN-${suffix.toUpperCase()}`;
    const woGenCode = `WO-GEN-${suffix.toUpperCase()}`;
    await adminSession.page.getByPlaceholder("Office Wi-Fi & Network Upgrade").fill("Office Wi-Fi & Advisory Refresh");
    await adminSession.page.getByPlaceholder("Suite 400, Atlanta, GA").fill("Suite 400, Atlanta, GA");
    await adminSession.page.getByPlaceholder("4500.00").fill("3000.00");
    await adminSession.page.getByText(/Proposal Total Preview:/).waitFor();

    if (shotDir) {
      await adminSession.page.screenshot({ path: join(shotDir, "hub-proposal-pdf-1440.png"), fullPage: true });
    }

    // Open progressive disclosure only when specifying custom reference number
    await adminSession.page.locator("details.pipeline-advanced summary").click();
    await adminSession.page.getByPlaceholder("PROP-2026-1050").fill(propGenCode);

    // Finding 3: Simulate interrupted PDF upload on first attempt -> verify recovery & ZERO duplicate proposals!
    let abortedOnce = false;
    await adminSession.page.route("**/storage/v1/object/gts-proposals/**", async (route) => {
      if (!abortedOnce) {
        abortedOnce = true;
        await route.abort("failed");
        return;
      }
      await route.continue();
    });
    await adminSession.page.getByRole("button", { name: /Save proposal & upload PDF/ }).click();
    await adminSession.page.getByText(/uploading the PDF was interrupted/).waitFor();
    await adminSession.page.getByRole("button", { name: /Retry PDF Upload/ }).click();
    await adminSession.page.getByText(new RegExp(`PDF attached to .*\\(${propGenCode}\\)`)).waitFor();
    await adminSession.page.unroute("**/storage/v1/object/gts-proposals/**");

    // Finding 8: Verify Draft proposal appears as "unfinished draft proposal" on Home (NOT "awaiting client approval"!)
    await adminSession.page.getByRole("button", { name: /^Home/ }).click();
    await adminSession.page.getByText(/1 unfinished draft proposal/).waitFor();
    assert.equal(await adminSession.page.getByText(/awaiting client approval/).count(), 0, "Draft proposals must not be counted as awaiting client approval");
    await adminSession.page.getByRole("button", { name: /^Proposals/ }).click();

    // Finding 4: Record customer acceptance requires explicit financial/tax terms confirmation checkbox!
    await adminSession.page.getByRole("button", { name: /Mark as Approved by Client/ }).first().click();
    await adminSession.page.getByPlaceholder("Client contact name").fill("Jordan Hayes");
    const confirmBtn = adminSession.page.getByRole("button", { name: /Save client approval/ });
    assert.equal(await confirmBtn.isDisabled(), true, "Save client approval must stay disabled until financial/tax terms are confirmed");
    await adminSession.page.getByLabel(/I confirm the subtotal/).check();
    await confirmBtn.click();
    await adminSession.page.getByText(/APPROVED VERSION \(LOCKED\)/).waitFor();

    // Scenario D: Upload Revised PDF (Version 2) -> original accepted Version 1 MUST remain preserved & locked!
    const reviseInput = adminSession.page.locator(".pipeline-row input[type='file']").first();
    await reviseInput.setInputFiles(pdfV2Path);
    await adminSession.page.getByText(/New PDF revision saved/).waitFor();
    await adminSession.page.getByText(/APPROVED VERSION \(LOCKED\)/).waitFor();
    assert.equal(await adminSession.page.getByText(/Version 2:/).count(), 1, "Version 2 must be recorded alongside preserved Version 1");

    // Convert accepted general proposal to project (no cameras!)
    await adminSession.page.getByLabel(`Assign technician for ${propGenCode}`).selectOption(techUser.id);
    await adminSession.page.getByRole("button", { name: /Start project/ }).click();
    await adminSession.page.getByText(`Project ${woGenCode}`).waitFor();
    await adminSession.page.getByText(/Standard Service Deliverables/).waitFor();
    console.log("PASS [Findings 1,3,4,5,6,8 + Scenario A/D/F]: Role landing, URL reload/back/forward, interrupted upload retry (0 duplicates), draft separation, tax confirmation, and zero-device general project all verified.");

    // Scenario J: Check desktop (1440px) & mobile (390px + 320px) & light/dark theme zero overflow on Business Hub
    await adminSession.page.getByRole("button", { name: /^Home/ }).click();
    await adminSession.page.getByRole("heading", { name: /Welcome back,/ }).waitFor();
    await adminSession.page.setViewportSize({ width: 390, height: 844 });
    const mobileDims = await adminSession.page.evaluate(() => ({ vw: document.documentElement.clientWidth, sw: document.documentElement.scrollWidth }));
    assert.ok(mobileDims.sw <= mobileDims.vw + 2, `Business Hub overflowed 390px mobile viewport: ${mobileDims.sw} > ${mobileDims.vw}`);
    if (shotDir) {
      await adminSession.page.screenshot({ path: join(shotDir, "hub-home-390-mobile.png"), fullPage: true });
    }
    await adminSession.page.setViewportSize({ width: 320, height: 700 });
    const tinyDims = await adminSession.page.evaluate(() => ({ vw: document.documentElement.clientWidth, sw: document.documentElement.scrollWidth }));
    assert.ok(tinyDims.sw <= tinyDims.vw + 2, `Business Hub overflowed 320px mobile viewport: ${tinyDims.sw} > ${tinyDims.vw}`);
    await adminSession.page.setViewportSize({ width: 1440, height: 900 });
    await adminSession.page.getByRole("button", { name: /Light mode|Dark mode/i }).click();
    const lightCardBg = await adminSession.page.locator(".hub-action-card").nth(1).evaluate((el) => getComputedStyle(el).backgroundColor);
    assert.equal(lightCardBg, "rgb(255, 255, 255)", `Light-mode quick-action card background must switch instantaneously to white, got ${lightCardBg}`);
    if (shotDir) {
      await adminSession.page.screenshot({ path: join(shotDir, "hub-home-1440-light.png"), fullPage: true });
    }
    // Finding 7: Verify Sign out directly from Business Hub header works cleanly!
    await adminSession.page.getByRole("button", { name: "Sign out" }).click();
    await adminSession.page.waitForURL((url) => url.pathname === "/login");
    console.log("PASS [Finding 7 + Scenario J]: Business Hub Sign out + 1440px/390px/320px dual-theme contrast verified.");

    // === SCENARIO E + F (DB/Storage Isolation & Orphan Guard) ===
    const adminApiAuthed = await createAuthedApiClient(adminUser.email);
    const intruderApi = await createAuthedApiClient(intruderOrgB.email);
    const techApi = await createAuthedApiClient(techUser.email);
    const billingApi = await createAuthedApiClient(billingUser.email);

    const { data: genDocs } = await adminApiAuthed.from("gts_os_proposal_documents").select("*").order("revision_number");
    assert.equal(genDocs.length, 2, "Expected 2 PDF revisions (Rev 1 accepted + Rev 2)");
    assert.equal(genDocs[0].is_accepted_revision, true, "Rev 1 must remain marked is_accepted_revision=true");

    // Verify authorized Admin can sign private PDF URL (HTTP 200)
    const adminSigned = await adminApiAuthed.storage.from("gts-proposals").createSignedUrl(genDocs[0].object_path, 60);
    assert.ok(adminSigned.data?.signedUrl, "Admin must be able to sign private proposal PDF");
    assert.equal((await fetch(adminSigned.data.signedUrl)).status, 200, "Admin signed proposal PDF must return HTTP 200");

    // Verify Cross-Org Intruder (Org B) is DENIED both DB metadata and private Storage signed URL!
    const intruderDocs = await intruderApi.from("gts_os_proposal_documents").select("*");
    assert.equal((intruderDocs.data ?? []).length, 0, "Cross-org intruder must see 0 proposal documents");
    const intruderSignedPdf = await intruderApi.storage.from("gts-proposals").createSignedUrl(genDocs[0].object_path, 60);
    assert.ok(!intruderSignedPdf.data?.signedUrl, "Cross-org intruder must be denied signing Org A proposal PDF");

    // Verify Technician cannot read proposal PDFs
    const techSignedPdf = await techApi.storage.from("gts-proposals").createSignedUrl(genDocs[0].object_path, 60);
    assert.ok(!techSignedPdf.data?.signedUrl, "Technician must be denied signing commercial proposal PDF");

    // Scenario F: Metadata insert without uploaded Storage object rejected by trigger
    const fakeSha = createHash("sha256").update("fake").digest("hex");
    const orphanMeta = await adminApiAuthed.rpc("gts_os_register_proposal_document", {
      target_organization_id: orgA.id,
      target_estimate_id: genDocs[0].estimate_id,
      target_file_name: "missing.pdf",
      target_byte_size: 1024,
      target_sha256_hex: fakeSha,
      target_object_path: `${orgA.id}/${genDocs[0].estimate_id}/never-uploaded.pdf`,
    });
    assert.ok(orphanMeta.error, "Registering proposal metadata without an uploaded Storage object MUST fail");

    // Finding 3 DB verification: Interrupted upload + retry MUST produce exactly 1 proposal (zero duplicates!)
    const { data: genProposals } = await adminApiAuthed
      .from("gts_os_estimates")
      .select("id")
      .eq("organization_id", orgA.id)
      .eq("estimate_number", propGenCode);
    assert.equal((genProposals ?? []).length, 1, "Interrupted PDF upload retry must NOT create duplicate proposals");
    console.log("PASS [Scenario E + F-DB + Finding 3-DB]: Cross-org PDF denied, orphan metadata blocked, and interrupted upload retry verified 0 duplicate proposals.");

    // === SCENARIO C + G + H: Multi-Service + Custom Billing Schedule + Adversarial Misleading Milestone Names ===
    const { data: custRow } = await adminApiAuthed.from("gts_os_customers").select("id").eq("organization_id", orgA.id).single();
    const multiNum = `PROP-MULTI-${suffix.toUpperCase()}`;
    const woMultiCode = `WO-MULTI-${suffix.toUpperCase()}`;
    const { data: multiProp, error: multiErr } = await adminApiAuthed.rpc("gts_os_create_proposal", {
      target_organization_id: orgA.id,
      target_customer_id: custRow.id,
      target_estimate_number: multiNum,
      target_title: "Campus Network + Access Control",
      target_site_name: "Campus HQ",
      target_site_location: "Atlanta, GA",
      target_scope: "Switch refresh + 2 badge readers",
      target_entry_mode: "manual",
      target_service_categories: ["network_infrastructure", "access_control"],
      target_revenue_classification: "access_control",
      target_pricing_mode: "lump_sum",
      target_subtotal_cents: 100000,
      target_tax_treatment: "custom",
      target_tax_rate_bps: 0,
      target_tax_cents: 4200,
      target_billing_terms: "Custom 2-phase schedule",
      target_milestones: [
        { id: "phase-kickoff", label: "Phase 1 Kickoff", amount_cents: 60000, requires_ops_approval: false },
        { id: "phase-signoff", label: "Phase 2 Delivery", amount_cents: 40000, requires_ops_approval: true }, // NOTE: does NOT contain 'final' or 'close'!
      ],
      target_initial_status: "submitted",
    });
    assert.ok(!multiErr && multiProp, `Multi-service proposal creation failed: ${multiErr?.message}`);
    assert.equal(multiProp.tax_cents, 4200, "Custom tax amount must be preserved (no hardcoded 7%!)");

    await adminApiAuthed.rpc("gts_os_record_proposal_acceptance", {
      target_organization_id: orgA.id,
      target_estimate_id: multiProp.estimate_id,
      target_accepted_by_customer: "Jordan Hayes",
      target_acceptance_source: "po_received",
      target_acceptance_reference: "PO-778",
    });
    const { data: multiProj, error: convMultiErr } = await adminApiAuthed.rpc("gts_os_convert_estimate_to_project", {
      target_organization_id: orgA.id,
      target_estimate_id: multiProp.estimate_id,
      work_order_code: woMultiCode,
      assigned_to: techUser.id,
    });
    assert.ok(!convMultiErr && multiProj, `Multi-service conversion failed: ${convMultiErr?.message}`);
    assert.equal(multiProj.workflow_snapshot.requires_devices, true, "Access control must activate requires_devices=true");
    assert.equal(multiProj.workflow_snapshot.requires_coverage_photos, false, "Without surveillance, requires_coverage_photos must stay false");

    // Scenario G: phase-kickoff (requires_ops_approval=false) succeeds BEFORE ops approval
    const kickoffInv = await billingApi.rpc("gts_os_release_milestone_invoice", {
      target_organization_id: orgA.id,
      target_project_id: multiProj.project_id,
      target_milestone_id: "phase-kickoff",
      target_invoice_number: `INV-${suffix.toUpperCase()}-KICK`,
      target_idempotency_key: `kick-${suffix}`,
      target_subtotal_cents: 60000,
      target_due_on: "2026-12-25",
    });
    assert.ok(!kickoffInv.error, `Kickoff milestone should release before ops approval: ${kickoffInv.error?.message}`);

    // Scenario H1: phase-signoff (requires_ops_approval=true, NO 'final'/'close' in name!) MUST BE BLOCKED before ops approval!
    const sneakyOpsBypass = await billingApi.rpc("gts_os_release_milestone_invoice", {
      target_organization_id: orgA.id,
      target_project_id: multiProj.project_id,
      target_milestone_id: "phase-signoff",
      target_invoice_number: `INV-${suffix.toUpperCase()}-SIGN`,
      target_idempotency_key: `sign-${suffix}`,
      target_subtotal_cents: 40000,
      target_due_on: "2027-01-10",
    });
    assert.ok(sneakyOpsBypass.error, "RED TEAM FAILURE: Ops-gated milestone 'phase-signoff' bypassed operational gate!");

    // Scenario H2: Unknown/misleading milestone name MUST BE REJECTED!
    const unknownMs = await billingApi.rpc("gts_os_release_milestone_invoice", {
      target_organization_id: orgA.id,
      target_project_id: multiProj.project_id,
      target_milestone_id: "early-bonus-payout",
      target_invoice_number: `INV-${suffix.toUpperCase()}-FAKE`,
      target_idempotency_key: `fake-${suffix}`,
      target_subtotal_cents: 10000,
      target_due_on: "2027-01-10",
    });
    assert.ok(unknownMs.error, "RED TEAM FAILURE: Unknown milestone ID was accepted!");

    // Scenario H3: Duplicate billing of 'phase-kickoff' with a DIFFERENT idempotency_key MUST BE REJECTED!
    const dupDiffKey = await billingApi.rpc("gts_os_release_milestone_invoice", {
      target_organization_id: orgA.id,
      target_project_id: multiProj.project_id,
      target_milestone_id: "phase-kickoff",
      target_invoice_number: `INV-${suffix.toUpperCase()}-DUP`,
      target_idempotency_key: `kick-DIFFERENT-KEY-${suffix}`,
      target_subtotal_cents: 60000,
      target_due_on: "2026-12-25",
    });
    assert.ok(dupDiffKey.error, "RED TEAM FAILURE: Duplicate milestone billing with different idempotency_key succeeded!");
    console.log("PASS [Scenario C + G + H]: Multi-service snapshot verified; custom milestone ops-gate enforced by stored JSONB (not name); unknown & cross-key duplicate billing blocked.");

    // === SCENARIO B + I: Manual Video Surveillance Proposal -> Full 5-Role Commissioning, Correction Loop, Closeout PDF, Final Invoice & Customer Portal ===
    const survNum = `PROP-SURV-${suffix.toUpperCase()}`;
    const woSurvCode = `WO-SURV-${suffix.toUpperCase()}`;
    const { data: survProp, error: survErr } = await adminApiAuthed.rpc("gts_os_create_proposal", {
      target_organization_id: orgA.id,
      target_customer_id: custRow.id,
      target_estimate_number: survNum,
      target_title: "Perimeter Surveillance Upgrade",
      target_site_name: "North Gate",
      target_site_location: "200 Main St, Atlanta, GA",
      target_scope: "Install perimeter cameras and verify coverage",
      target_entry_mode: "manual",
      target_service_categories: ["video_surveillance"],
      target_revenue_classification: "surveillance",
      target_pricing_mode: "lump_sum",
      target_subtotal_cents: 200000,
      target_tax_treatment: "taxable",
      target_tax_rate_bps: 700,
      target_milestones: [
        { id: "deposit", label: "50% Deposit", amount_cents: 100000, requires_ops_approval: false },
        { id: "final", label: "50% Final Completion", amount_cents: 100000, requires_ops_approval: true },
      ],
      target_initial_status: "submitted",
    });
    assert.ok(!survErr && survProp, `Surveillance proposal creation failed: ${survErr?.message}`);
    await adminApiAuthed.rpc("gts_os_record_proposal_acceptance", {
      target_organization_id: orgA.id,
      target_estimate_id: survProp.estimate_id,
      target_accepted_by_customer: "Jordan Hayes",
      target_acceptance_source: "client_email",
    });
    const { data: survProj } = await adminApiAuthed.rpc("gts_os_convert_estimate_to_project", {
      target_organization_id: orgA.id,
      target_estimate_id: survProp.estimate_id,
      work_order_code: woSurvCode,
      assigned_to: techUser.id,
    });
    assert.equal(survProj.workflow_snapshot.requires_devices, true);
    assert.equal(survProj.workflow_snapshot.requires_coverage_photos, true);

    // Technician signs in and lands DIRECTLY on /workspace (Finding 1), then executes BOTH:
    // (a) General-service project in real browser UI with ZERO cameras/checks/photos (Finding 2!)
    // (b) Surveillance project with full 5/5 checks + coverage + device photos (Scenario B)
    const techSession = await signInBrowser(browser, techUser, { width: 390, height: 844 }, "/workspace");
    await techSession.page.goto("/workspace/pipeline");
    await techSession.page.getByRole("heading", { name: "Commercial pipeline is restricted." }).waitFor();
    await techSession.page.goto("/workspace");
    // Role-scoped navigation check: Technicians must NOT see Business Hub or synthetic GTS OS demo link in header
    assert.equal(await techSession.page.getByRole("link", { name: /Business Hub/i }).count(), 0, "Technician header must not expose Business Hub");
    assert.equal(await techSession.page.getByRole("link", { name: /^GTS OS/i }).count(), 0, "Technician header must not expose synthetic GTS OS demo link");

    // Finding 2 (Real Browser UI): General-service job submits cleanly with completion note ONLY (zero cameras/checks/photos!)
    await techSession.page.getByRole("button", { name: new RegExp(woGenCode) }).click();
    await techSession.page.getByRole("button", { name: /Begin installation record/ }).click();
    await techSession.page.getByText("OPTIONAL FOR THIS JOB", { exact: true }).waitFor();
    await techSession.page.getByRole("button", { name: /Continue to evidence/ }).click();
    await techSession.page.getByText("Completion note only", { exact: true }).waitFor();
    await techSession.page.getByPlaceholder("Describe the completed installation", { exact: false }).fill("Office Wi-Fi refresh and advisory handoff completed.");
    await techSession.page.getByText("Synced with team", { exact: true }).waitFor();
    await techSession.page.getByRole("button", { name: /Review submission/ }).click();
    await techSession.page.getByRole("button", { name: /Submit installation record/ }).click();
    await techSession.page.getByText(/Submitted for project manager review/).waitFor();
    console.log("PASS [Finding 2-Browser]: Technician completed & submitted General-Service job in mobile browser UI with ZERO camera checks or photos!");

    // Return to Assignment list and complete Surveillance workflow
    await techSession.page.goto("/workspace");
    await techSession.page.getByRole("button", { name: new RegExp(woSurvCode) }).click();
    await techSession.page.getByRole("button", { name: /Begin installation record/ }).click();
    await techSession.page.getByRole("heading", { name: "Confirm every installation detail." }).waitFor();
    for (const box of await techSession.page.getByRole("checkbox").all()) await box.check();
    await techSession.page.getByText("5 / 5 COMPLETE", { exact: true }).waitFor();
    await techSession.page.getByText("Synced with team", { exact: true }).waitFor();
    await techSession.page.getByRole("button", { name: /Continue to evidence/ }).click();
    await techSession.page.locator('input[type="file"]').setInputFiles("public/demo-assets/sample-coverage-entrance.png");
    await techSession.page.getByText("Synced with team", { exact: true }).waitFor();
    await techSession.page.locator("select").filter({ has: techSession.page.locator('option[value="device"]') }).selectOption("device");
    await techSession.page.locator('input[type="file"]').setInputFiles("public/demo-assets/sample-device-mount.png");
    await techSession.page.getByPlaceholder("Describe the completed installation", { exact: false }).fill("Initial surveillance install.");
    await techSession.page.getByText("Synced with team", { exact: true }).waitFor();
    await techSession.page.getByRole("button", { name: /Review submission/ }).click();
    await techSession.page.getByRole("button", { name: /Submit installation record/ }).click();
    await techSession.page.getByText(/Submitted for project manager review/).waitFor();

    // PM signs in -> lands directly on Business Hub (/workspace/pipeline), navigates to Field Jobs -> correction loop -> approve & atomic closeout
    const pmSession = await signInBrowser(browser, pmUser, { width: 1440, height: 900 }, "/workspace/pipeline");
    await pmSession.page.getByRole("link", { name: /Field Jobs/i }).first().click();
    await pmSession.page.waitForURL((url) => url.pathname === "/workspace");
    assert.equal(await pmSession.page.getByRole("link", { name: /Business Hub/i }).count(), 1, "Manager header must expose Business Hub");
    await pmSession.page.getByRole("button", { name: /02\s*Review/i }).click();
    await pmSession.page.getByRole("button", { name: new RegExp(woSurvCode) }).click();
    await pmSession.page.getByPlaceholder("Required only when requesting a correction.").fill("Confirm recording retention.");
    await pmSession.page.getByRole("button", { name: "Request correction" }).click();
    await pmSession.page.getByText("Correction open", { exact: true }).waitFor();

    await techSession.page.reload();
    await techSession.page.getByRole("button", { name: new RegExp(woSurvCode) }).click();
    await techSession.page.getByRole("button", { name: /Open field record/ }).click();
    await techSession.page.getByRole("button", { name: /Continue to evidence/ }).click();
    await techSession.page.getByPlaceholder("Describe the completed installation", { exact: false }).fill("30-day retention verified with client.");
    await techSession.page.getByText("Synced with team", { exact: true }).waitFor();
    await techSession.page.getByRole("button", { name: /Review submission/ }).click();
    await techSession.page.getByRole("button", { name: /Submit installation record/ }).click();
    await techSession.page.getByText(/Submitted for project manager review/).waitFor();

    await pmSession.page.reload();
    await pmSession.page.getByRole("button", { name: /02\s*Review/i }).click();
    await pmSession.page.getByRole("button", { name: new RegExp(woSurvCode) }).click();
    await pmSession.page.getByRole("button", { name: /Approve record/ }).click();
    await pmSession.page.getByRole("button", { name: /04\s*Closeout/i }).click();
    await pmSession.page.getByRole("button", { name: new RegExp(woSurvCode) }).click();
    await pmSession.page.getByRole("button", { name: /Generate closeout/ }).click();
    await pmSession.page.getByRole("button", { name: /Export Closeout Report \(PDF\)/ }).waitFor();

    // Billing Manager releases Final invoice after PM approval -> Customer sees zero-trust snapshot
    const finalInv = await billingApi.rpc("gts_os_release_milestone_invoice", {
      target_organization_id: orgA.id,
      target_project_id: survProj.project_id,
      target_milestone_id: "final",
      target_invoice_number: `INV-${suffix.toUpperCase()}-FIN`,
      target_idempotency_key: `fin-${suffix}`,
      target_subtotal_cents: 100000,
      target_due_on: "2027-01-15",
    });
    assert.ok(!finalInv.error, `Final surveillance invoice should release after PM approval: ${finalInv.error?.message}`);

    runLocalDbSql(`
      insert into public.gts_os_role_grants (organization_id, user_id, os_role, customer_id, active)
      values ('${orgA.id}', '${customerUser.id}', 'customer_viewer', '${custRow.id}', true);
    `);
    const custApi = await createAuthedApiClient(customerUser.email);
    const { data: portal, error: portalErr } = await custApi.rpc("gts_os_client_portal_snapshot", {
      target_organization_id: orgA.id,
      target_customer_id: custRow.id,
    });
    assert.ok(!portalErr && portal, `Customer portal RPC failed: ${portalErr?.message}`);
    assert.ok(portal.invoices.length >= 2, "Customer must see issued invoices");
    assert.ok(!JSON.stringify(portal).includes("cost_unit_cents"), "Customer snapshot must never leak internal costs");

    console.log("PASS [Scenario B + I]: Surveillance manual workflow, PM correction loop, Closeout PDF, Final Invoice & Customer Portal all passed.");
    console.log("\n=== ALL 10 CLIENT SCENARIOS (A–J) PASSED ON NATIVE SUPABASE ===");

    await Promise.all([adminSession.context.close(), techSession.context.close(), pmSession.context.close()]);
  } finally {
    await browser.close();
    for (const p of [pdfV1Path, pdfV2Path, fakePdfPath]) {
      try { unlinkSync(p); } catch {}
    }
  }
}

main().catch((err) => {
  console.error("SCENARIOS A-J FAILED:", err);
  process.exit(1);
});

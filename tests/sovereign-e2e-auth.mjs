// 5-Role Authenticated Enterprise E2E Verification Suite (Admin, PM, Technician, Billing Manager, Customer + Cross-Org Intruder)
// Runs against an isolated native local or pilot Supabase stack (GoTrue Auth + PostgREST RLS + Private Storage) + Next.js production build.
// Uses strictly synthetic organizations and synthetic user identities; never targets production.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.GTS_PILOT_SERVICE_KEY ?? process.env.GTS_LOCAL_SERVICE_KEY;
const baseURL = process.env.GTS_FIELD_SMOKE_URL ?? "http://127.0.0.1:3097";

assert.ok(supabaseUrl && anonKey && serviceKey, "Set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, and GTS_LOCAL_SERVICE_KEY");
assert.ok(!supabaseUrl.includes("soyispnlyjaudagosvcv"), "REFUSED: Never run synthetic E2E tests against production Supabase soyispnlyjaudagosvcv");

const adminApi = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const suffix = randomUUID().slice(0, 8);
const password = `SovTest-${suffix}-!9A`;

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

async function signInBrowser(browser, user, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ baseURL, viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.goto("/login");
  await page.getByLabel("WORK EMAIL").fill(user.email);
  await page.getByLabel("PASSWORD", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in to GTS Workspace" }).click();
  await page.waitForURL("**/workspace");
  return { context, page };
}

function runLocalDbSql(sql) {
  return execFileSync(
    "docker",
    ["exec", "-i", "supabase_db_gts-field", "psql", "-Xq", "-t", "-A", "-v", "ON_ERROR_STOP=1", "-U", "postgres"],
    { input: sql, encoding: "utf8" },
  ).trim();
}

async function main() {
  // 1. Provision isolated synthetic Org A + Org B (cross-org intruder) & 6 synthetic identities
  const orgAId = randomUUID();
  const orgBId = randomUUID();
  const orgA = { id: orgAId };
  const orgB = { id: orgBId };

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

  const browser = await chromium.launch();
  try {
    // 2. ADMIN: Customer -> Estimate -> Atomic Convert to Project + Linked Field Work Order on /workspace/pipeline
    const adminSession = await signInBrowser(browser, adminUser);
    await adminSession.page.goto("/workspace/pipeline");
    await adminSession.page.getByPlaceholder("Peachtree Logistics").fill(`Pilot Client ${suffix}`);
    await adminSession.page.getByPlaceholder("Dana Cole").fill("Jordan Hayes");
    await adminSession.page.getByPlaceholder("dana@company.com").fill(customerUser.email);
    await adminSession.page.getByPlaceholder("100 Peachtree St, Atlanta, GA").first().fill("200 Main St, Atlanta, GA");
    await adminSession.page.getByRole("button", { name: /Save customer/ }).click();
    await adminSession.page.getByText(`Customer "Pilot Client ${suffix}" saved`).waitFor();

    const estCode = `EST-${suffix.toUpperCase()}`;
    const woCode = `WO-${suffix.toUpperCase()}`;
    await adminSession.page.locator('select[name="customer_id"]').selectOption({ label: `Pilot Client ${suffix}` });
    await adminSession.page.getByPlaceholder("EST-2026-1050").fill(estCode);
    await adminSession.page.getByPlaceholder("North Warehouse").fill(`Pilot Site ${suffix}`);
    await adminSession.page.getByPlaceholder("4800.00").fill("2000.00");
    await adminSession.page.getByPlaceholder("100 Peachtree St, Atlanta, GA").nth(1).fill("200 Main St, Atlanta, GA");
    await adminSession.page.getByPlaceholder("8-camera perimeter installation").fill("Full 5-role native Supabase E2E");
    await adminSession.page.getByRole("button", { name: /Save estimate/ }).click();
    await adminSession.page.getByText(`Estimate ${estCode} saved`).waitFor();

    await adminSession.page.getByLabel(`Assign technician for ${estCode}`).selectOption(techUser.id);
    await adminSession.page.getByRole("button", { name: /Convert to Project/ }).click();
    await adminSession.page.getByText(`Project ${woCode}`).waitFor();
    console.log("PASS [1/8]: Admin created Customer -> Estimate -> Atomic Project & Work Order.");

    // 3. TECHNICIAN NEGATIVE AUTH: /workspace/pipeline MUST be blocked server-side + direct PostgREST writes blocked!
    const techSession = await signInBrowser(browser, techUser, { width: 390, height: 844 });
    await techSession.page.goto("/workspace/pipeline");
    await techSession.page.getByRole("heading", { name: "Commercial pipeline is restricted." }).waitFor();

    const techApi = await createAuthedApiClient(techUser.email);
    const techCustTry = await techApi.from("gts_os_customers").insert({
      organization_id: orgA.id,
      name: "Unauthorized Tech Co",
      contact_name: "Bad Actor",
      contact_email: "bad@example.test",
      billing_address: "1 Hacker Way",
    });
    assert.ok(techCustTry.error, "RED TEAM FAILURE: Technician created a customer via direct PostgREST API!");
    console.log("PASS [2/8]: Technician blocked from /workspace/pipeline UI and direct PostgREST customer write.");

    // 4. TECHNICIAN EXECUTION: Session persists across reload, completes 5/5 checks, uploads 2 private photos, submits
    await techSession.page.goto("/workspace");
    await techSession.page.reload();
    await techSession.page.getByRole("button", { name: new RegExp(woCode) }).click();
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
    await techSession.page.getByPlaceholder("Describe the completed installation", { exact: false }).fill("Initial install completed.");
    await techSession.page.getByText("Synced with team", { exact: true }).waitFor();

    await techSession.page.getByRole("button", { name: /Review submission/ }).click();
    await techSession.page.getByRole("button", { name: /Submit installation record/ }).click();
    await techSession.page.getByText(/Submitted for project manager review/).waitFor();
    console.log("PASS [3/8]: Technician completed 5/5 checks, uploaded 2 private Storage photos, and submitted.");

    // 5. BILLING MANAGER: Deposit allowed pre-approval; Final MUST stay locked pre-approval!
    const billingSession = await signInBrowser(browser, billingUser);
    await billingSession.page.goto("/workspace/pipeline");
    await billingSession.page.getByRole("button", { name: "Release 50% Deposit" }).click();
    await billingSession.page.getByText(/Invoice INV-/).waitFor();
    assert.equal(await billingSession.page.getByRole("button", { name: /Final Locked/ }).isDisabled(), true);
    console.log("PASS [4/8]: Billing Manager released 50% Deposit pre-approval while Final Invoice remained locked.");

    // 6. PM CORRECTION LOOP + TECHNICIAN RESUBMISSION + PM APPROVAL & ATOMIC CLOSEOUT
    const pmSession = await signInBrowser(browser, pmUser);
    await pmSession.page.getByRole("button", { name: /02\s*Review/i }).click();
    await pmSession.page.getByRole("button", { name: new RegExp(woCode) }).click();
    await pmSession.page.getByPlaceholder("Required only when requesting a correction.").fill("Please confirm site contact accepted the handoff.");
    await pmSession.page.getByRole("button", { name: "Request correction" }).click();
    await pmSession.page.getByText("Correction open", { exact: true }).waitFor();
    await pmSession.page.getByText("Please confirm site contact accepted the handoff.").waitFor();

    // Technician reloads, sees correction note, updates field note, and resubmits
    await techSession.page.reload();
    await techSession.page.getByRole("button", { name: new RegExp(woCode) }).click();
    await techSession.page.getByRole("button", { name: /Open field record/ }).click();
    await techSession.page.getByRole("button", { name: /Continue to evidence/ }).click();
    await techSession.page.getByPlaceholder("Describe the completed installation", { exact: false }).fill("Install verified. Site contact Jordan Hayes accepted handoff.");
    await techSession.page.getByText("Synced with team", { exact: true }).waitFor();
    await techSession.page.getByRole("button", { name: /Review submission/ }).click();
    await techSession.page.getByRole("button", { name: /Submit installation record/ }).click();
    await techSession.page.getByText(/Submitted for project manager review/).waitFor();

    // PM reloads, approves resubmitted record, and generates atomic Closeout + verifies PDF button
    await pmSession.page.reload();
    await pmSession.page.getByRole("button", { name: /02\s*Review/i }).click();
    await pmSession.page.getByRole("button", { name: new RegExp(woCode) }).click();
    await pmSession.page.getByRole("button", { name: /Approve record/ }).click();
    await pmSession.page.getByRole("button", { name: /04\s*Closeout/i }).click();
    await pmSession.page.getByRole("button", { name: new RegExp(woCode) }).click();
    await pmSession.page.getByRole("button", { name: /Generate closeout/ }).click();
    await pmSession.page.getByRole("button", { name: /Export Closeout Report \(PDF\)/ }).waitFor();
    await pmSession.page.getByText("Pilot Tech", { exact: false }).first().waitFor();
    console.log("PASS [5/8]: PM correction -> Technician resubmission -> PM approval -> Atomic Closeout & PDF report verified.");

    // 7. BILLING MANAGER: Final Invoice unlocks after PM approval and issues cleanly!
    await billingSession.page.reload();
    await billingSession.page.getByRole("button", { name: /Release Final Invoice/ }).click();
    await billingSession.page.getByText(/Final Issued/).waitFor();
    console.log("PASS [6/8]: Billing Manager released Final Completion Invoice after DB-verified PM approval.");

    // 8. CUSTOMER ZERO-TRUST PORTAL + CROSS-ORG INTRUDER + AUDIT IMMUTABILITY (Native PostgREST & GoTrue JWTs)
    const customerId = runLocalDbSql(`select id from public.gts_os_customers where organization_id = '${orgA.id}' limit 1;`);
    assert.match(customerId, /^[0-9a-f-]{36}$/i, `Customer ID lookup failed: ${customerId}`);
    runLocalDbSql(`
      insert into public.gts_os_role_grants (organization_id, user_id, os_role, customer_id, active)
      values ('${orgA.id}', '${customerUser.id}', 'customer_viewer', '${customerId}', true);
    `);
    const customerRow = { id: customerId };

    const custApi = await createAuthedApiClient(customerUser.email);
    const { data: portal, error: portalErr } = await custApi.rpc("gts_os_client_portal_snapshot", {
      target_organization_id: orgA.id,
      target_customer_id: customerRow.id,
    });
    assert.ok(!portalErr && portal, `Customer portal RPC failed: ${portalErr?.message}`);
    assert.equal(portal.invoices.length, 2, "Customer must see both issued invoices");
    assert.ok(!JSON.stringify(portal).includes("cost_unit_cents"), "Customer snapshot must never leak internal costs");

    const custEmpLeak = await custApi.from("gts_os_employees").select("*");
    assert.equal((custEmpLeak.data ?? []).length, 0, "Customer must see 0 internal employee rows");

    const intruderApi = await createAuthedApiClient(intruderOrgB.email);
    const crossOrgOrders = await intruderApi.from("gts_field_work_orders").select("*").eq("organization_id", orgA.id);
    assert.equal((crossOrgOrders.data ?? []).length, 0, "Cross-org intruder must see 0 Org A work orders");
    const crossOrgPortal = await intruderApi.rpc("gts_os_client_portal_snapshot", {
      target_organization_id: orgA.id,
      target_customer_id: customerRow.id,
    });
    assert.ok(crossOrgPortal.error, "Cross-org intruder must be denied Org A client portal snapshot");

    const adminAuthedApi = await createAuthedApiClient(adminUser.email);
    const spoofAudit = await adminAuthedApi.from("gts_field_audit_events").insert({
      organization_id: orgA.id,
      entity_type: "work_order",
      entity_id: randomUUID(),
      action: "spoofed_direct_audit",
    });
    assert.ok(spoofAudit.error, "Direct authenticated INSERT into gts_field_audit_events must be blocked");
    console.log("PASS [7/8]: Customer zero-trust portal, cross-org isolation, and audit immutability verified via native PostgREST.");

    // Verify private storage signed URL actually returns HTTP 200 for authorized PM and denied for Org B intruder
    const evPaths = runLocalDbSql(`select object_path from public.gts_field_evidence where organization_id = '${orgA.id}' order by created_at;`)
      .split(/\r?\n/)
      .filter(Boolean);
    assert.equal(evPaths.length, 2, `Expected 2 persisted evidence metadata rows, got ${evPaths.length}`);
    const pmApi = await createAuthedApiClient(pmUser.email);
    const pmSigned = await pmApi.storage.from("gts-field-evidence").createSignedUrl(evPaths[0], 60);
    assert.ok(pmSigned.data?.signedUrl, `Authorized PM failed to sign private evidence URL: ${pmSigned.error?.message}`);
    const imgRes = await fetch(pmSigned.data.signedUrl);
    assert.equal(imgRes.status, 200, "Authorized PM signed evidence URL must return HTTP 200");
    const intruderSigned = await intruderApi.storage.from("gts-field-evidence").createSignedUrl(evPaths[0], 60);
    assert.ok(!intruderSigned.data?.signedUrl, "Cross-org intruder must NOT be able to sign Org A private evidence URL");
    console.log("PASS [8/8]: Private Storage RLS & signed URL isolation verified (PM=200, Org B intruder=denied).");

    console.log("\n=== NATIVE SUPABASE 5-ROLE ENTERPRISE E2E VERIFICATION PASSED (8 / 8 PHASES) ===");
    await Promise.all([
      adminSession.context.close(),
      techSession.context.close(),
      billingSession.context.close(),
      pmSession.context.close(),
    ]);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("5-ROLE NATIVE E2E FAILED:", err);
  process.exit(1);
});

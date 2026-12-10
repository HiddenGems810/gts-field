// 5-Role Authenticated Enterprise E2E Verification Suite (Admin, PM, Technician, Billing Manager, Customer)
// Runs against an isolated local or pilot Supabase stack + Next.js production build.
// Uses strictly synthetic organizations and synthetic user identities; never targets production.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.GTS_PILOT_SERVICE_KEY ?? process.env.GTS_LOCAL_SERVICE_KEY;
const baseURL = process.env.GTS_FIELD_SMOKE_URL ?? "http://127.0.0.1:3000";

assert.ok(supabaseUrl && anonKey && serviceKey, "Set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, and GTS_PILOT_SERVICE_KEY");
assert.ok(!supabaseUrl.includes("soyispnlyjaudagosvcv"), "REFUSED: Never run synthetic E2E tests against production Supabase soyispnlyjaudagosvcv");

const adminApi = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const suffix = randomUUID().slice(0, 8);
const password = `SovTest-${suffix}-!9A`;
const orgSlug = `sov-pilot-${suffix}`;

async function createSyntheticUser(prefix) {
  const email = `${prefix}-${suffix}@sovereign.example.test`;
  const { data, error } = await adminApi.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(`Failed creating ${prefix}: ${error?.message}`);
  return { id: data.user.id, email };
}

async function signInBrowser(browser, user, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ baseURL, viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  await page.goto("/login");
  await page.getByLabel("WORK EMAIL").fill(user.email);
  await page.getByLabel("PASSWORD", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in to GTS Workspace" }).click();
  await page.waitForURL("**/workspace");
  return { context, page };
}

async function main() {
  // 1. Provision isolated synthetic organization & 5 role identities
  const { data: org, error: orgErr } = await adminApi
    .from("gts_field_organizations")
    .insert({ slug: orgSlug, name: `Sovereign Pilot ${suffix}` })
    .select("id")
    .single();
  assert.ok(!orgErr && org?.id, `Org creation failed: ${orgErr?.message}`);

  const adminUser = await createSyntheticUser("admin");
  const pmUser = await createSyntheticUser("pm");
  const techUser = await createSyntheticUser("tech");
  const billingUser = await createSyntheticUser("billing");
  const customerUser = await createSyntheticUser("customer");

  await adminApi.from("gts_field_members").insert([
    { organization_id: org.id, user_id: adminUser.id, role: "admin", display_name: "Pilot Admin" },
    { organization_id: org.id, user_id: pmUser.id, role: "project_manager", display_name: "Pilot PM" },
    { organization_id: org.id, user_id: techUser.id, role: "technician", display_name: "Pilot Tech" },
    { organization_id: org.id, user_id: billingUser.id, role: "technician", display_name: "Pilot Billing" },
  ]);
  await adminApi.from("gts_os_role_grants").insert([
    { organization_id: org.id, user_id: billingUser.id, os_role: "billing_manager", active: true },
  ]);

  const browser = await chromium.launch();
  try {
    // 2. Admin creates Customer -> Estimate -> Converts to Project + Field Work Order on /workspace/pipeline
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
    await adminSession.page.getByPlaceholder("8-camera perimeter installation").fill("Full 5-role E2E verification");
    await adminSession.page.getByRole("button", { name: /Save estimate/ }).click();
    await adminSession.page.getByText(`Estimate ${estCode} saved`).waitFor();

    await adminSession.page.getByLabel(`Assign technician for ${estCode}`).selectOption(techUser.id);
    await adminSession.page.getByRole("button", { name: /Convert to Project/ }).click();
    await adminSession.page.getByText(`Project ${woCode}`).waitFor();

    // 3. Technician negative security check: /workspace/pipeline MUST be blocked server-side!
    const techSession = await signInBrowser(browser, techUser, { width: 390, height: 844 });
    await techSession.page.goto("/workspace/pipeline");
    await techSession.page.getByRole("heading", { name: "Commercial pipeline is restricted." }).waitFor();

    // 4. Technician completes installation, uploads private coverage + device photos, submits on /workspace
    await techSession.page.goto("/workspace");
    await techSession.page.getByRole("button", { name: new RegExp(woCode) }).click();
    await techSession.page.getByRole("button", { name: /Begin installation record/ }).click();
    for (const box of await techSession.page.getByRole("checkbox").all()) await box.check();
    await techSession.page.getByRole("button", { name: /Continue to evidence/ }).click();
    await techSession.page.locator('input[type="file"]').setInputFiles("public/demo-assets/sample-coverage-entrance.png");
    await techSession.page.getByText("Synced with team", { exact: true }).waitFor();
    await techSession.page.locator("select").filter({ has: techSession.page.locator('option[value="device"]') }).selectOption("device");
    await techSession.page.locator('input[type="file"]').setInputFiles("public/demo-assets/sample-device-mount.png");
    await techSession.page.getByPlaceholder("Describe the completed installation", { exact: false }).fill("E2E verified handoff.");
    await techSession.page.getByRole("button", { name: /Review submission/ }).click();
    await techSession.page.getByRole("button", { name: /Submit installation record/ }).click();
    await techSession.page.getByText(/Submitted for project manager review/).waitFor();

    // 5. Billing Manager verifies Deposit allowed pre-approval & Final locked pre-approval
    const billingSession = await signInBrowser(browser, billingUser);
    await billingSession.page.goto("/workspace/pipeline");
    await billingSession.page.getByRole("button", { name: "Release 50% Deposit" }).click();
    await billingSession.page.getByText(/Invoice INV-/).waitFor();
    assert.equal(await billingSession.page.getByRole("button", { name: /Final Locked/ }).isDisabled(), true);

    // 6. PM approves & closes record in /workspace
    const pmSession = await signInBrowser(browser, pmUser);
    await pmSession.page.getByRole("button", { name: /Review/ }).first().click();
    await pmSession.page.getByRole("button", { name: new RegExp(woCode) }).click();
    await pmSession.page.getByRole("button", { name: /Approve record/ }).click();
    await pmSession.page.getByRole("button", { name: /Closeout/ }).first().click();
    await pmSession.page.getByRole("button", { name: /Generate closeout/ }).click();
    await pmSession.page.getByRole("button", { name: /Export Closeout Report \(PDF\)/ }).waitFor();

    // 7. Billing Manager releases Final Invoice after PM operational approval
    await billingSession.page.reload();
    await billingSession.page.getByRole("button", { name: /Release Final Invoice/ }).click();
    await billingSession.page.getByText(/Final Issued/).waitFor();

    // 8. Customer portal zero-trust check via native PostgREST RPC
    const { data: customerRow } = await adminApi.from("gts_os_customers").select("id").eq("organization_id", org.id).single();
    await adminApi.from("gts_os_role_grants").insert({
      organization_id: org.id,
      user_id: customerUser.id,
      os_role: "customer_viewer",
      customer_id: customerRow.id,
      active: true,
    });
    const custClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    await custClient.auth.signInWithPassword({ email: customerUser.email, password });
    const { data: portal, error: portalErr } = await custClient.rpc("gts_os_client_portal_snapshot", {
      target_organization_id: org.id,
      target_customer_id: customerRow.id,
    });
    assert.ok(!portalErr && portal, `Customer portal RPC failed: ${portalErr?.message}`);
    assert.equal(portal.invoices.length, 2, "Customer must see both issued invoices");
    assert.ok(!JSON.stringify(portal).includes("cost_unit_cents"), "Customer snapshot must never leak internal costs");

    console.log("5-ROLE ENTERPRISE E2E VERIFICATION PASSED (Admin, PM, Tech, Billing, Customer)");
    await Promise.all([adminSession.context.close(), techSession.context.close(), billingSession.context.close(), pmSession.context.close()]);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error("5-ROLE E2E FAILED:", err);
  process.exit(1);
});

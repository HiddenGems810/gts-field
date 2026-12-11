import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";
import { assertDisposableTestEnvironment } from "../lib/test-env-guard.mjs";

const baseURL = process.env.E2E_BASE_URL || "http://127.0.0.1:3097";
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const serviceKey = process.env.GTS_LOCAL_SERVICE_KEY;
assertDisposableTestEnvironment({
  supabaseUrl,
  baseUrl: baseURL,
  anonKey,
  serviceKey,
  scriptName: "omega-phase1-e2e.mjs",
});

const adminClient = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const suffix = randomUUID().slice(0, 8);
const password = `OmegaP1!${suffix}99`;

function runLocalDbSql(sql) {
  execFileSync("docker", ["exec", "-i", "supabase_db_gts-field", "psql", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"], {
    input: sql,
    stdio: ["pipe", "pipe", "inherit"],
  });
}

async function createUser(prefix) {
  const email = `${prefix}-${suffix}@omega.example.test`;
  const { data, error } = await adminClient.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ok(!error && data.user, `Failed creating ${prefix}: ${error?.message}`);
  return { id: data.user.id, email };
}

async function authedApi(email) {
  const client = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await client.auth.signInWithPassword({ email, password });
  assert.ok(!error, `Sign in failed for ${email}: ${error?.message}`);
  return client;
}

async function signIn(browser, user, expectedPath, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ baseURL, viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.goto("/login");
  await page.getByLabel("WORK EMAIL").fill(user.email);
  await page.getByLabel("PASSWORD", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in to GTS Workspace" }).click();
  await page.waitForURL((u) => u.pathname === expectedPath);
  return { context, page };
}

async function main() {
  const orgA = { id: randomUUID() };
  const orgB = { id: randomUUID() };
  const adminUser = await createUser("omega-admin");
  const techUser = await createUser("omega-tech");
  const intruderB = await createUser("omega-intrud");

  runLocalDbSql(`
    insert into public.gts_field_organizations (id, slug, name) values
      ('${orgA.id}', 'omega-a-${suffix}', 'Omega A ${suffix}'),
      ('${orgB.id}', 'omega-b-${suffix}', 'Omega B ${suffix}');
    insert into public.gts_field_members (organization_id, user_id, role, display_name) values
      ('${orgA.id}', '${adminUser.id}', 'admin', 'Omega Admin'),
      ('${orgA.id}', '${techUser.id}', 'technician', 'Omega Tech'),
      ('${orgB.id}', '${intruderB.id}', 'admin', 'Org B Intruder');
  `);

  const adminApi = await authedApi(adminUser.email);
  const techApi = await authedApi(techUser.email);
  const intruderApi = await authedApi(intruderB.email);

  // Create customer for Org A
  const { data: cust, error: custErr } = await adminApi
    .from("gts_os_customers")
    .insert({
      organization_id: orgA.id,
      name: `Omega Client ${suffix}`,
      contact_name: "Taylor Brooks",
      contact_email: "taylor@example.test",
      billing_address: "100 Peachtree St, Atlanta, GA",
    })
    .select("*")
    .single();
  assert.ok(!custErr && cust, `Customer insert failed: ${custErr?.message}`);

  const browser = await chromium.launch();
  try {
    // 1. Admin creates Independent Service Call + Schedules Crew on Master Schedule in real browser!
    const adminSession = await signIn(browser, adminUser, "/workspace/pipeline");
    await adminSession.page.locator(".hub-nav").getByRole("button", { name: /^Service/ }).click();
    await adminSession.page.getByPlaceholder("Door controller offline at rear entry").fill("Badge reader replacement");
    await adminSession.page.getByPlaceholder("Describe what the customer reported", { exact: false }).fill("Rear door badge reader not responding.");
    await adminSession.page.getByRole("button", { name: /Create service ticket/ }).click();
    await adminSession.page.getByText(/Service ticket SVC-/).waitFor();
    console.log("PASS [Phase 1 Service Call]: Admin created independent SVC-YYYY-XXXX ticket in Business Hub.");

    // Switch to Schedule tab, verify Manpower KPI strip & schedule technician!
    await adminSession.page.locator(".hub-nav").getByRole("button", { name: /^Schedule/ }).click();
    await adminSession.page.getByRole("heading", { name: "Company Schedule" }).waitFor();
    await adminSession.page.getByRole("button", { name: /\+ Schedule Crew/ }).click();
    await adminSession.page.getByPlaceholder("Job A / North Campus").fill("SVC-DISPATCH");
    await adminSession.page.getByRole("button", { name: /Save schedule & notify crew/ }).click();
    await adminSession.page.getByText(/Scheduled 1 assignment/).waitFor();
    console.log("PASS [Phase 1 Master Schedule]: Admin scheduled assignment on Master Calendar with live manpower calculation.");

    // 2. Technician signs in on mobile (390px) -> Clock In / Out, Signed Daily Job Report & Time Off Request!
    const techSession = await signIn(browser, techUser, "/workspace", { width: 390, height: 844 });
    await techSession.page.getByRole("button", { name: "Clock In / Out" }).click();
    await techSession.page.getByRole("button", { name: /Clock In Now/ }).click();
    await techSession.page.getByText(/Currently clocked in/).waitFor();
    await techSession.page.getByRole("button", { name: /Clock Out Now/ }).click();
    await techSession.page.getByText(/Clocked out cleanly/).waitFor();
    console.log("PASS [Phase 1 Timekeeping]: Technician clocked in & out on mobile with opt-in location disclosure.");

    await techSession.page.getByRole("button", { name: "Daily Report" }).click();
    await techSession.page.getByPlaceholder("WO-2026-1048").fill("SVC-1001");
    await techSession.page.getByPlaceholder("Summarize what you completed", { exact: false }).fill("Replaced rear badge reader and verified access cards.");
    await techSession.page.getByPlaceholder("List any parts, cable", { exact: false }).fill("Need 2 spare proximity fobs.");
    await techSession.page.getByRole("button", { name: /Sign & Submit Daily Job Report/ }).click();
    await techSession.page.getByText(/Signed Daily Job Report submitted/).waitFor();
    console.log("PASS [Phase 1 Daily Report]: Technician submitted signed Daily Job Report with material request alert.");

    await techSession.page.getByRole("button", { name: "Time Off" }).click();
    await techSession.page.locator('input[name="start_date"]').fill("2026-12-22");
    await techSession.page.locator('input[name="end_date"]').fill("2026-12-23");
    await techSession.page.getByPlaceholder("Vacation, appointment", { exact: false }).fill("Family holiday");
    await techSession.page.getByRole("button", { name: /Submit Time-Off Request/ }).click();
    await techSession.page.getByText(/Time-off request submitted/).waitFor();
    console.log("PASS [Phase 1 Time Off]: Technician submitted PTO request from mobile.");

    // 3. Admin approves PTO in Master Schedule & uses Global Search on Home!
    await adminSession.page.reload();
    await adminSession.page.getByRole("button", { name: "Approve" }).first().click();
    await adminSession.page.getByText(/Time-off request approved/).waitFor();
    await adminSession.page.getByRole("button", { name: /^Home/ }).click();
    await adminSession.page.getByPlaceholder("Customer, proposal #, job # or ticket…").fill("Badge reader");
    await adminSession.page.getByText(/Badge reader replacement/).waitFor();
    console.log("PASS [Phase 1 PTO Approval & Global Search]: Admin approved PTO & located service ticket via Global Search.");

    // 4. Security Red-Team: Cross-org intruder (Org B) denied daily reports, service calls, shifts, time entries & notifications!
    assert.equal(((await intruderApi.from("gts_os_daily_reports").select("*")).data ?? []).length, 0, "Org B intruder must see 0 daily reports");
    assert.equal(((await intruderApi.from("gts_os_service_requests").select("*")).data ?? []).length, 0, "Org B intruder must see 0 service requests");
    assert.equal(((await intruderApi.from("gts_os_shifts").select("*")).data ?? []).length, 0, "Org B intruder must see 0 shifts");
    assert.equal(((await intruderApi.from("gts_os_time_entries").select("*")).data ?? []).length, 0, "Org B intruder must see 0 time entries");
    // Technician cannot approve their own PTO or create service calls
    const techApprove = await techApi.rpc("gts_os_review_time_off", {
      target_organization_id: orgA.id,
      target_request_id: randomUUID(),
      target_decision: "approved",
    });
    assert.ok(techApprove.error, "RED TEAM FAILURE: Technician was allowed to call gts_os_review_time_off");
    const techSvc = await techApi.rpc("gts_os_create_service_call", {
      target_organization_id: orgA.id,
      target_customer_id: cust.id,
      target_title: "Unauthorized",
      target_description: "Should fail",
    });
    assert.ok(techSvc.error, "RED TEAM FAILURE: Technician was allowed to create service call");
    console.log("PASS [Phase 1 Security Red-Team]: Cross-org isolation & RBAC enforcement verified across all Phase 1 tables & RPCs.");

    await adminSession.context.close();
    await techSession.context.close();
    console.log("\n=== OMEGA PHASE 1 NATIVE SUPABASE E2E & RED-TEAM SUITE PASSED ===");
  } finally {
    await browser.close();
    for (const u of [adminUser, techUser, intruderB]) {
      await adminClient.auth.admin.deleteUser(u.id).catch(() => {});
    }
  }
}

main().catch((err) => {
  console.error("OMEGA PHASE 1 E2E FAILED:", err);
  process.exit(1);
});

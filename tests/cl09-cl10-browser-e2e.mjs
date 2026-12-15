/**
 * Project Omega — REQ-CL-09 & REQ-CL-10 Native Supabase Authenticated Browser Acceptance Suite
 * Exercises real GoTrue Auth, PostgREST Data API, PostgreSQL column-level privileges,
 * and rendered Next.js Manager (1440x900) & Technician (390x844) Playwright sessions
 * against isolated local Supabase (http://127.0.0.1:54321) with synthetic records only.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";
import { assertDisposableTestEnvironment } from "../lib/test-env-guard.mjs";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:54321";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SERVICE_KEY = process.env.GTS_LOCAL_SERVICE_KEY;
const BASE_URL = process.env.E2E_BASE_URL || "http://127.0.0.1:3096";

assertDisposableTestEnvironment({
  supabaseUrl: SUPABASE_URL,
  baseUrl: BASE_URL,
  anonKey: ANON_KEY,
  serviceKey: SERVICE_KEY,
  scriptName: "cl09-cl10-browser-e2e.mjs",
});

const adminClient = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function runLocalDbSql(sql) {
  return execFileSync(
    "docker",
    ["exec", "-i", "supabase_db_gts-field", "psql", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres", "-t", "-A"],
    { input: sql, stdio: ["pipe", "pipe", "inherit"] },
  ).toString("utf8").trim();
}

async function createAuthUser(email, password) {
  const { data, error } = await adminClient.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ifError(error);
  return data.user;
}

async function getAccessToken(email, password) {
  const client = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  assert.ifError(error);
  return data.session.access_token;
}

async function signInBrowser(browser, email, password, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ baseURL: BASE_URL, viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(25_000);
  await page.goto("/login");
  await page.getByLabel("WORK EMAIL").fill(email);
  await page.getByLabel("PASSWORD", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in to GTS Workspace" }).click();
  await page.waitForURL((u) => u.pathname.startsWith("/workspace"), { timeout: 25_000 });
  return { context, page };
}

async function run() {
  const t0 = Date.now();
  const suffix = randomUUID().slice(0, 8);
  const pw = `Cl0910!${suffix}99`;
  const orgId = randomUUID();

  const adminUser = await createAuthUser(`cl-admin-${suffix}@gts.test`, pw);
  const pmUser = await createAuthUser(`cl-pm-${suffix}@gts.test`, pw);
  const tech1User = await createAuthUser(`cl-tech1-${suffix}@gts.test`, pw);
  const tech2User = await createAuthUser(`cl-tech2-${suffix}@gts.test`, pw);

  const masterCustId = randomUUID();
  const siteCustId = randomUUID();
  const archiveCustId = randomUUID();
  const unusedCustId = randomUUID();
  const siteLocId = randomUUID();
  const estId = randomUUID();
  const projId = randomUUID();

  runLocalDbSql(`
    insert into public.gts_field_organizations (id, slug, name)
    values ('${orgId}', 'cl09-${suffix}', 'CL0910 Synthetic Org ${suffix}');

    insert into public.gts_field_members (organization_id, user_id, role, display_name, active) values
      ('${orgId}', '${adminUser.id}', 'admin', 'Admin Owner', true),
      ('${orgId}', '${pmUser.id}', 'project_manager', 'PM Manager', true),
      ('${orgId}', '${tech1User.id}', 'technician', 'Tech Alpha', true),
      ('${orgId}', '${tech2User.id}', 'technician', 'Tech Beta', true);

    insert into public.gts_os_customers (id, organization_id, name, contact_name, contact_email, billing_address, payment_terms, account_tier) values
      ('${masterCustId}', '${orgId}', 'Synth Master District', 'Director A', 'master@synth.test', '100 Main St', 'Net 30', 'regional'),
      ('${siteCustId}', '${orgId}', 'Synth Site School', 'Principal B', 'site@synth.test', '200 School Rd', 'Net 30', 'standard'),
      ('${archiveCustId}', '${orgId}', 'Synth Archive Co', 'Contact C', 'arch@synth.test', '300 Oak Ave', 'Net 30', 'standard'),
      ('${unusedCustId}', '${orgId}', 'Synth Unused Typo', 'Nobody', 'unused@synth.test', 'N/A', 'Net 30', 'standard');

    insert into public.gts_os_customer_locations (id, organization_id, customer_id, location_code, label, address, city, state)
    values ('${siteLocId}', '${orgId}', '${siteCustId}', 'SCH-01', 'Middle Campus', '200 School Rd', 'Homer', 'GA');

    insert into public.gts_os_estimates (id, organization_id, customer_id, estimate_number, title, site_name, site_location, status, subtotal_cents, tax_rate_bps, tax_cents, total_cents, primary_location_id)
    values ('${estId}', '${orgId}', '${siteCustId}', 'PROP-E2E-1', 'Campus AV & Cabling', 'Middle Campus', '200 School Rd', 'accepted', 1500000, 0, 0, 1500000, '${siteLocId}');

    insert into public.gts_os_projects (id, organization_id, customer_id, estimate_id, project_code, proposal_title, status, contract_base_cents, primary_location_id)
    values ('${projId}', '${orgId}', '${siteCustId}', '${estId}', 'PRJ-E2E-1', 'Campus AV & Cabling', 'in_field', 1500000, '${siteLocId}');
  `);

  // =========================================================================
  // 1. REAL POSTGREST DATA API DENIAL TESTS (Column-Level Privileges + RLS)
  // =========================================================================
  const adminJwt = await getAccessToken(`cl-admin-${suffix}@gts.test`, pw);
  const pmJwt = await getAccessToken(`cl-pm-${suffix}@gts.test`, pw);

  const patchStatusRes = await fetch(`${SUPABASE_URL}/rest/v1/gts_os_customers?id=eq.${archiveCustId}`, {
    method: "PATCH",
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${pmJwt}`, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "archived" }),
  });
  assert.equal(patchStatusRes.status, 403, `Direct Data API PATCH status must return 403, got ${patchStatusRes.status}`);

  const patchOrgRes = await fetch(`${SUPABASE_URL}/rest/v1/gts_os_customers?id=eq.${archiveCustId}`, {
    method: "PATCH",
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${adminJwt}`, "Content-Type": "application/json" },
    body: JSON.stringify({ organization_id: randomUUID() }),
  });
  assert.equal(patchOrgRes.status, 403, `Direct Data API PATCH organization_id must return 403, got ${patchOrgRes.status}`);

  const deleteCustRes = await fetch(`${SUPABASE_URL}/rest/v1/gts_os_customers?id=eq.${unusedCustId}`, {
    method: "DELETE",
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${adminJwt}` },
  });
  assert.equal(deleteCustRes.status, 403, `Direct Data API DELETE customer must return 403, got ${deleteCustRes.status}`);

  console.log("PASS [Data API Denial]: Direct PATCH status/org_id and DELETE customer all returned HTTP 403");

  const browser = await chromium.launch({ headless: true });
  try {
    // =========================================================================
    // 2. ADMIN BROWSER SESSION: REQ-CL-09 CUSTOMER LIFECYCLE
    // =========================================================================
    const { context: adminCtx, page: adminPage } = await signInBrowser(browser, `cl-admin-${suffix}@gts.test`, pw, { width: 1440, height: 900 });

    await adminPage.goto("/workspace/pipeline?section=customers");
    await adminPage.getByRole("heading", { name: "Customers" }).waitFor();

    // 2a. Edit Customer
    await adminPage.getByRole("button", { name: /Synth Master District/i }).click();
    await adminPage.getByRole("button", { name: "Edit Customer" }).click();
    const nameInput = adminPage.getByLabel("COMPANY / ACCOUNT NAME");
    await nameInput.fill("Synth Master District Revised");
    await adminPage.getByRole("button", { name: "Save Customer Changes" }).click();
    await adminPage.getByRole("heading", { name: "Synth Master District Revised" }).waitFor();
    const { data: editedRow } = await adminClient.from("gts_os_customers").select("name,version").eq("id", masterCustId).single();
    assert.equal(editedRow.name, "Synth Master District Revised");
    assert.equal(editedRow.version, 2);
    console.log("PASS [Browser CL-09 Edit]: Updated name persisted to DB (version=2)");

    // 2b. Archive & Restore Customer
    await adminPage.getByRole("button", { name: "← All Customers" }).click();
    await adminPage.getByRole("button", { name: /Synth Archive Co/i }).click();
    await adminPage.getByRole("button", { name: "Archive", exact: true }).click();
    await adminPage.getByRole("button", { name: "Archive Customer" }).click();
    await adminPage.getByRole("status").filter({ hasText: /Archived/i }).waitFor();
    const { data: archRow } = await adminClient.from("gts_os_customers").select("status").eq("id", archiveCustId).single();
    assert.equal(archRow.status, "archived");

    await adminPage.getByRole("button", { name: "Restore Customer" }).click();
    await adminPage.getByRole("button", { name: "Restore to Active" }).click();
    await adminPage.getByRole("status").filter({ hasText: /Restored/i }).waitFor();
    const { data: restRow } = await adminClient.from("gts_os_customers").select("status").eq("id", archiveCustId).single();
    assert.equal(restRow.status, "active");
    console.log("PASS [Browser CL-09 Archive/Restore]: Archived and restored cleanly with DB verification");

    // 2c. Delete Unused Customer
    await adminPage.getByRole("button", { name: "← All Customers" }).click();
    await adminPage.getByRole("button", { name: /Synth Unused Typo/i }).click();
    await adminPage.getByRole("button", { name: "Delete Unused" }).click();
    await adminPage.getByPlaceholder("Synth Unused Typo").fill("Synth Unused Typo");
    await adminPage.getByRole("button", { name: "Permanently Delete Unused Customer" }).click();
    await adminPage.getByRole("status").filter({ hasText: /Permanently deleted/i }).waitFor();
    const { data: delCheck } = await adminClient.from("gts_os_customers").select("id").eq("id", unusedCustId);
    assert.equal(delCheck.length, 0);
    console.log("PASS [Browser CL-09 Delete Unused]: Permanently deleted 0-dependency customer");

    // 2d. Protected Deletion Rejection + Master Account Consolidation
    await adminPage.getByRole("button", { name: /Synth Site School/i }).click();
    await adminPage.getByRole("button", { name: "Delete Unused" }).click();
    await adminPage.getByText(/Permanent deletion blocked/i).waitFor();
    const { data: stillExists } = await adminClient.from("gts_os_customers").select("id").eq("id", siteCustId);
    assert.equal(stillExists.length, 1);

    await adminPage.getByRole("button", { name: /Consolidate into Master/i }).click();
    await adminPage.getByLabel("DESTINATION MASTER CUSTOMER ACCOUNT").selectOption(masterCustId);
    await adminPage.getByText(/I confirm this account restructuring/i).click();
    await adminPage.getByRole("button", { name: "Consolidate Account" }).click();
    await adminPage.getByRole("status").filter({ hasText: /Consolidated/i }).waitFor();

    const { data: mergedRow } = await adminClient.from("gts_os_customers").select("status,merged_into_customer_id").eq("id", siteCustId).single();
    assert.equal(mergedRow.status, "merged");
    assert.equal(mergedRow.merged_into_customer_id, masterCustId);
    console.log("PASS [Browser CL-09 Protected Delete + Master Merge]: Blocked delete, consolidated site into master in DB");

    // =========================================================================
    // 3. ADMIN BROWSER SESSION: PORTALED ASSIGN CREW DRAWER + 4 SHIFT TASKS
    // =========================================================================
    await adminPage.goto("/workspace/pipeline?section=schedule");
    await adminPage.getByRole("button", { name: /\+ Assign Crew/i }).click();

    const drawerDialog = adminPage.getByRole("dialog", { name: "Schedule Shift and Notify Crew" });
    await drawerDialog.waitFor();
    const headBox = await drawerDialog.getByRole("heading", { name: /Schedule Shift/i }).boundingBox();
    assert.ok(headBox && headBox.y >= 0 && headBox.y < 120, `Portaled Assign Crew header must be visible and unclipped, got y=${headBox?.y}`);

    // Escape dismissal
    await adminPage.keyboard.press("Escape");
    await drawerDialog.waitFor({ state: "hidden" });
    console.log("PASS [Browser P2 Drawer]: Portaled Assign Crew header visible (y=" + Math.round(headBox.y) + ") and Escape dismisses cleanly");

    // Reopen, assign 2 techs + paste Corey's 4 tasks
    await adminPage.getByRole("button", { name: /\+ Assign Crew/i }).click();
    await drawerDialog.waitFor();
    // Ensure both Tech Alpha & Tech Beta are selected
    for (const techName of ["Tech Alpha", "Tech Beta"]) {
      const chip = drawerDialog.getByRole("button", { name: techName });
      const cls = (await chip.getAttribute("class")) || "";
      if (!cls.includes("is-selected")) await chip.click();
    }
    // Unselect Admin Owner / PM Manager if pre-selected
    for (const nonTech of ["Admin Owner", "PM Manager"]) {
      const chip = drawerDialog.getByRole("button", { name: nonTech });
      if ((await chip.count()) > 0) {
        const cls = (await chip.getAttribute("class")) || "";
        if (cls.includes("is-selected")) await chip.click();
      }
    }

    await drawerDialog.getByPlaceholder(/Pull cable C17/i).fill(
      [
        "Pull cable C17 to DMARC Location",
        "Test & Label all cables",
        "Generate Asbuilt, return to office",
        'Mount 98" TV in main conference room',
      ].join("\n"),
    );
    await drawerDialog.getByRole("button", { name: /Publish & Notify Crew/i }).click();
    await drawerDialog.waitFor({ state: "hidden" });

    const { data: createdShifts } = await adminClient.from("gts_os_shifts").select("id,assignment_group_id,shift_date").eq("organization_id", orgId);
    assert.equal(createdShifts.length, 2, "Expected 2 crew shift rows");
    assert.equal(createdShifts[0].assignment_group_id, createdShifts[1].assignment_group_id, "Both techs must share 1 assignment_group_id");
    const groupId = createdShifts[0].assignment_group_id;

    const { data: createdTasks } = await adminClient.from("gts_os_shift_tasks").select("id,description,is_completed").eq("assignment_group_id", groupId).order("sort_order");
    assert.equal(createdTasks.length, 4, "Expected exactly 4 shared crew tasks (zero per-tech duplication)");
    console.log("PASS [Browser CL-10 Create]: 2-tech crew shift created with 4 canonical shared tasks");

    // =========================================================================
    // 4. TECHNICIAN MOBILE SESSION (390x844): FAILED NETWORK RECOVERY + CHECKOFF
    // =========================================================================
    const { context: techCtx, page: techPage } = await signInBrowser(browser, `cl-tech1-${suffix}@gts.test`, pw, { width: 390, height: 844 });
    await techPage.getByRole("button", { name: /My Schedule/i }).click();
    await techPage.getByText("Pull cable C17 to DMARC Location").waitFor();

    const overflowMobile = await techPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.equal(overflowMobile, false, "Mobile 390x844 technician checklist must have zero horizontal overflow");

    // Simulate failed network request -> must show error & NOT persist completion
    await techPage.route("**/rest/v1/rpc/gts_os_toggle_shift_task", (route) => route.abort("failed"));
    const firstCheckbox = techPage.getByRole("checkbox", { name: /Pull cable C17/i });
    await firstCheckbox.click();
    await techPage.getByRole("alert").waitFor();
    const { data: taskAfterFail } = await adminClient.from("gts_os_shift_tasks").select("is_completed").eq("id", createdTasks[0].id).single();
    assert.equal(taskAfterFail.is_completed, false, "Failed network toggle MUST NOT mark task completed in DB");
    await techPage.unroute("**/rest/v1/rpc/gts_os_toggle_shift_task");

    // Retry cleanly -> persists attribution & timestamp
    await firstCheckbox.click();
    await techPage.getByText(/Completed by/i).waitFor();
    const { data: taskAfterOk } = await adminClient.from("gts_os_shift_tasks").select("is_completed,completed_by_name,completed_at").eq("id", createdTasks[0].id).single();
    assert.equal(taskAfterOk.is_completed, true);
    assert.equal(taskAfterOk.completed_by_name, "Tech Alpha");
    assert.ok(taskAfterOk.completed_at, "completed_at timestamp must be persisted");
    console.log("PASS [Browser CL-10 Mobile Tech + Network Recovery]: Failed toggle recovered cleanly; DB attributed to Tech Alpha");

    await techCtx.close();

    // =========================================================================
    // 5. ADMIN VERIFIES PROGRESS + COMPLETED-TASK IMMUTABILITY + ALT+DRAG COPY
    // =========================================================================
    await adminPage.reload();
    await adminPage.getByText("☑ 1/4 tasks").first().waitFor();

    // Open ShiftDetailsDrawer -> Tasks (1/4) -> verify completed task Edit button is disabled
    await adminPage.locator(".sched-pill").first().click();
    await adminPage.getByRole("tab", { name: /Tasks \(1\/4\)/i }).click();
    const firstEditBtn = adminPage.locator(".shift-tasks-box li").first().getByRole("button", { name: "Edit" });
    assert.equal(await firstEditBtn.isDisabled(), true, "Completed task Edit button must be disabled to preserve historical integrity");
    await adminPage.getByRole("button", { name: "Close shift details" }).click();

    // Perform actual Alt + Drag duplication to next day cell
    const srcPill = adminPage.locator(".sched-pill").first();
    const targetCell = adminPage.locator("tbody tr").first().locator("td").nth(2); // Next day column
    await srcPill.evaluate((el) => {
      const dt = new DataTransfer();
      el.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, altKey: true, dataTransfer: dt }));
    });
    await targetCell.evaluate((el) => {
      const dt = new DataTransfer();
      el.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, altKey: true, dataTransfer: dt }));
      el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, altKey: true, dataTransfer: dt }));
    });
    await adminPage.getByText(/Alt\/Option \+ Drag; tasks reset to incomplete/i).waitFor();

    const { data: allTasksAfterDup } = await adminClient.from("gts_os_shift_tasks").select("assignment_group_id,is_completed,completed_at").eq("organization_id", orgId);
    const origTasks = allTasksAfterDup.filter((t) => t.assignment_group_id === groupId);
    const dupTasks = allTasksAfterDup.filter((t) => t.assignment_group_id !== groupId);
    assert.equal(origTasks.filter((t) => t.is_completed).length, 1, "Original shift must retain 1 completed task");
    assert.equal(dupTasks.length, 4, "Duplicated shift must have 4 copied tasks");
    assert.equal(dupTasks.filter((t) => t.is_completed || t.completed_at !== null).length, 0, "Duplicated shift tasks must all be reset to incomplete");
    console.log("PASS [Browser CL-10 Manager Progress + Immutability + Alt+Drag]: Verified 1/4 badge, disabled Edit, and clean Alt+Drag reset");

    await adminCtx.close();
  } finally {
    await browser.close();
    runLocalDbSql(`
      delete from public.gts_field_audit_events where organization_id = '${orgId}';
      delete from public.gts_os_shift_tasks where organization_id = '${orgId}';
      delete from public.gts_os_shifts where organization_id = '${orgId}';
      delete from public.gts_os_customer_restructures where organization_id = '${orgId}';
      delete from public.gts_os_projects where organization_id = '${orgId}';
      delete from public.gts_os_estimates where organization_id = '${orgId}';
      delete from public.gts_os_customer_locations where organization_id = '${orgId}';
      delete from public.gts_os_customers where organization_id = '${orgId}';
      delete from public.gts_os_employees where organization_id = '${orgId}';
      delete from public.gts_field_members where organization_id = '${orgId}';
      delete from public.gts_field_organizations where id = '${orgId}';
    `);
    for (const u of [adminUser, pmUser, tech1User, tech2User]) {
      await adminClient.auth.admin.deleteUser(u.id);
    }
  }

  console.log(`\nALL NATIVE SUPABASE AUTHENTICATED BROWSER ACCEPTANCE CHECKS PASSED (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
}

run().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});

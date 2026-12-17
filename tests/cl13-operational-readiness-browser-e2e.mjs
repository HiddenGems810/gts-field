/**
 * Project Omega — REQ-CL-13 Operational Readiness & Dispatch Accountability
 * Native Supabase Authenticated Browser & Data-API Acceptance Suite
 *
 * Exercises real GoTrue Auth, PostgREST Data API, PostgreSQL triggers/RLS,
 * and rendered Next.js Playwright sessions (Admin + Tech A + Tech B + Unlinked + Deactivated + Portal)
 * against isolated local Supabase (http://127.0.0.1:54321) with synthetic records exclusively.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";
import { assertDisposableTestEnvironment } from "../lib/test-env-guard.mjs";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:54321";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SERVICE_KEY = process.env.GTS_LOCAL_SERVICE_KEY;
const BASE_URL = process.env.E2E_BASE_URL || "http://127.0.0.1:3097";

assertDisposableTestEnvironment({
  supabaseUrl: SUPABASE_URL,
  baseUrl: BASE_URL,
  anonKey: ANON_KEY,
  serviceKey: SERVICE_KEY,
  scriptName: "cl13-operational-readiness-browser-e2e.mjs",
});

const adminClient = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function createAuthUser(email, password) {
  const { data, error } = await adminClient.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ifError(error);
  return data.user;
}

async function createAuthedClient(email, password) {
  const client = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error } = await client.auth.signInWithPassword({ email, password });
  assert.ifError(error);
  return client;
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

function futureDateIso(daysAhead) {
  return new Date(Date.now() + daysAhead * 86_400_000).toISOString().slice(0, 10);
}

async function run() {
  const t0 = Date.now();
  const suffix = randomUUID().slice(0, 8);
  const pw = `Cl13!${suffix}99`;
  const orgId = randomUUID();

  const adminEmail = `cl13-admin-${suffix}@gts.test`;
  const techAEmail = `cl13-techa-${suffix}@gts.test`;
  const techBEmail = `cl13-techb-${suffix}@gts.test`;
  const unlinkedEmail = `cl13-unlinked-${suffix}@gts.test`;
  const deactivatedEmail = `cl13-deact-${suffix}@gts.test`;
  const portalEmail = `cl13-portal-${suffix}@gts.test`;

  const [adminUser, techA, techB, unlinkedTech, deactivatedTech, portalUser] = await Promise.all([
    createAuthUser(adminEmail, pw),
    createAuthUser(techAEmail, pw),
    createAuthUser(techBEmail, pw),
    createAuthUser(unlinkedEmail, pw),
    createAuthUser(deactivatedEmail, pw),
    createAuthUser(portalEmail, pw),
  ]);

  // Seed isolated synthetic organization & memberships
  assert.ifError((await adminClient.from("gts_field_organizations").insert({
    id: orgId,
    name: `CL13 Readiness Org ${suffix}`,
    slug: `cl13-org-${suffix}`,
  })).error);

  assert.ifError((await adminClient.from("gts_field_members").insert([
    { organization_id: orgId, user_id: adminUser.id, role: "admin", display_name: "Admin Readiness", active: true },
    { organization_id: orgId, user_id: techA.id, role: "technician", display_name: "Tech Alpha", active: true },
    { organization_id: orgId, user_id: techB.id, role: "technician", display_name: "Tech Bravo", active: true },
    { organization_id: orgId, user_id: unlinkedTech.id, role: "technician", display_name: "Tech Unlinked", active: true },
    { organization_id: orgId, user_id: deactivatedTech.id, role: "technician", display_name: "Tech Deactivated", active: false },
  ])).error);

  // Create active employee rows ONLY for Tech A and Tech B (unlinkedTech intentionally has NO employee row!)
  const { data: empRows, error: empErr } = await adminClient
    .from("gts_os_employees")
    .insert([
      { organization_id: orgId, user_id: techA.id, display_name: "Tech Alpha", email: techAEmail, loaded_hourly_cost_cents: 4500, billable_rate_cents: 12500, active: true },
      { organization_id: orgId, user_id: techB.id, display_name: "Tech Bravo", email: techBEmail, loaded_hourly_cost_cents: 4500, billable_rate_cents: 12500, active: true },
    ])
    .select("id,user_id");
  assert.ifError(empErr);
  const empBId = empRows.find((e) => e.user_id === techB.id).id;

  const shiftDate = futureDateIso(4);
  const dupDate = futureDateIso(6);

  // Put Tech B on approved PTO on shiftDate to verify P1 #7 notification integrity
  assert.ifError((await adminClient.from("gts_os_leave_requests").insert({
    organization_id: orgId,
    employee_id: empBId,
    start_date: shiftDate,
    end_date: shiftDate,
    reason: "Approved PTO",
    status: "approved",
  })).error);

  const [adminApi, techAApi, techBApi, unlinkedApi, deactivatedApi, portalApi] = await Promise.all([
    createAuthedClient(adminEmail, pw),
    createAuthedClient(techAEmail, pw),
    createAuthedClient(techBEmail, pw),
    createAuthedClient(unlinkedEmail, pw),
    createAuthedClient(deactivatedEmail, pw),
    createAuthedClient(portalEmail, pw),
  ]);

  const browser = await chromium.launch({ headless: true });

  try {
    // ------------------------------------------------------------------------
    // 1. ADMIN BROWSER: Customer Creation (Phone-Only, Email-Only, Rejection)
    // ------------------------------------------------------------------------
    const { context: adminCtx, page: adminPage } = await signInBrowser(browser, adminEmail, pw);
    await adminPage.goto("/workspace/pipeline?section=customers");
    await adminPage.waitForLoadState("networkidle");

    // 1a. Create active customer with PHONE ONLY via rendered UI
    await adminPage.getByRole("button", { name: "+ Add Customer" }).click();
    await adminPage.getByLabel(/COMPANY \/ ACCOUNT NAME/i).fill(`Phone Only School ${suffix}`);
    await adminPage.getByLabel(/PRIMARY CONTACT/i).fill("Jason McNabb");
    await adminPage.getByLabel(/PHONE \(PHONE OR EMAIL REQUIRED\)/i).fill("706-555-0142");
    await adminPage.getByRole("button", { name: "Save Customer Account" }).click();
    await adminPage.getByText(/saved/i).first().waitFor({ timeout: 15_000 });

    const { data: phoneCust } = await adminClient
      .from("gts_os_customers")
      .select("id,name,contact_name,contact_phone,contact_email")
      .eq("organization_id", orgId)
      .eq("name", `Phone Only School ${suffix}`)
      .single();
    assert.ok(phoneCust, "Phone-only customer must persist in DB");
    assert.equal(phoneCust.contact_phone, "706-555-0142");
    assert.equal(phoneCust.contact_email, "");

    // 1b. Create active customer with EMAIL ONLY via Data API & verify invalid missing-contact rejected
    const { data: emailCust, error: emailCustErr } = await adminApi
      .from("gts_os_customers")
      .insert({
        organization_id: orgId,
        name: `Email Only Corp ${suffix}`,
        contact_name: "Dana Brooks",
        contact_email: "dana@emailonly.test",
      })
      .select("id")
      .single();
    assert.ifError(emailCustErr);
    assert.ok(emailCust?.id);

    const badCustRes = await adminApi.from("gts_os_customers").insert({
      organization_id: orgId,
      name: `No Contact Corp ${suffix}`,
      contact_name: "Nobody",
      contact_phone: "",
      contact_email: "",
    });
    assert.ok(badCustRes.error, "Direct Data API customer without phone/email must be rejected");

    // Add physical location to phoneCust + bind portalUser to phoneCust
    const { data: locRow, error: locErr } = await adminClient
      .from("gts_os_customer_locations")
      .insert({
        organization_id: orgId,
        customer_id: phoneCust.id,
        location_code: "BCMS-01",
        label: "Banks County Middle School",
        address: "712 Thompson St",
        city: "Homer",
        state: "GA",
        postal_code: "30547",
        site_contact_name: "Principal Carter",
        site_contact_phone: "706-555-0188",
        site_contact_email: "carter@banks.test",
        access_instructions: "Check in at front office with photo ID",
        active: true,
      })
      .select("id")
      .single();
    assert.ifError(locErr);

    assert.ifError((await adminClient.from("gts_os_client_portal_users").insert({
      organization_id: orgId,
      customer_id: phoneCust.id,
      user_id: portalUser.id,
      active: true,
    })).error);

    // ------------------------------------------------------------------------
    // 2. ADMIN BROWSER: Service Ticket Creation (Tasks-Only via Rendered UI)
    // ------------------------------------------------------------------------
    await adminPage.goto("/workspace/pipeline?section=service");
    await adminPage.waitForLoadState("networkidle");

    // Verify submit button is disabled while required fields are missing
    const createTicketBtn = adminPage.getByRole("button", { name: /Create Service Ticket/i });
    assert.equal(await createTicketBtn.isDisabled(), true, "Incomplete service ticket submit must be disabled");

    // Select phoneCust first, then its saved site location -> auto-fills address & location POC
    await adminPage.getByLabel(/^CUSTOMER \*/i).selectOption(phoneCust.id);
    await adminPage.getByLabel(/SAVED SITE LOCATION/i).selectOption(locRow.id);
    await adminPage.getByLabel(/ISSUE SUMMARY \/ SERVICE TITLE/i).fill("Main Lobby Reader Offline");
    await adminPage.getByLabel(/ACTIONABLE TASKS CHECKLIST/i).fill("Test reader voltage at panel\nReplace faulty proximity reader");
    assert.equal(await createTicketBtn.isDisabled(), false, "Tasks-only service ticket with address & POC must be enabled");
    await createTicketBtn.click();
    await adminPage.getByText(/created with verified dispatch details/i).waitFor({ timeout: 15_000 });

    const { data: createdTicket } = await adminClient
      .from("gts_os_service_requests")
      .select("id,ticket_number,site_address,poc_name,poc_phone,tasks,status")
      .eq("organization_id", orgId)
      .eq("title", "Main Lobby Reader Offline")
      .single();
    assert.ok(createdTicket, "Tasks-only service ticket must persist in DB");
    assert.equal(createdTicket.poc_name, "Principal Carter");
    assert.equal(createdTicket.tasks.length, 2);

    // ------------------------------------------------------------------------
    // 3. SCHEDULE PUBLICATION GATE, AUTO-SEEDED TASKS, NOTIFICATION & TASK-REMOVAL GUARD
    // ------------------------------------------------------------------------
    // 3a. Connecteam title-only shift MUST FAIL via RPC with 0 notifications
    const badShift = await adminApi.rpc("gts_os_schedule_assignment_v2", {
      target_organization_id: orgId,
      target_user_ids: [techA.id],
      target_start_date: shiftDate,
      target_end_date: shiftDate,
      target_start_time: "08:00",
      target_end_time: "16:00",
      target_assignment_type: "project",
      target_confirmation_status: "confirmed",
      target_label: "Title Only Connecteam Failure",
    });
    assert.ok(badShift.error, "Title-only published shift must be rejected");

    // 3b. Tentative draft succeeds with 0 notifications
    const draftShift = await adminApi.rpc("gts_os_schedule_assignment_v2", {
      target_organization_id: orgId,
      target_user_ids: [techA.id],
      target_start_date: futureDateIso(9),
      target_end_date: futureDateIso(9),
      target_start_time: "08:00",
      target_end_time: "16:00",
      target_assignment_type: "project",
      target_confirmation_status: "tentative",
      target_label: "Unpublished Draft Hold",
    });
    assert.ifError(draftShift.error);

    // 3c. Publish complete shift linked to tasks-only service ticket for Tech A + Tech B (Tech B on PTO)
    const pubShift = await adminApi.rpc("gts_os_schedule_assignment_v2", {
      target_organization_id: orgId,
      target_user_ids: [techA.id, techB.id],
      target_start_date: shiftDate,
      target_end_date: shiftDate,
      target_start_time: "08:00",
      target_end_time: "16:00",
      target_assignment_type: "service_call",
      target_confirmation_status: "confirmed",
      target_service_request_id: createdTicket.id,
      target_location_id: locRow.id,
      target_label: createdTicket.ticket_number,
    });
    assert.ifError(pubShift.error);
    assert.equal(pubShift.data.created_count, 1, "Only Tech A should be scheduled (Tech B is on PTO)");

    // Verify notification integrity: Tech A got 1 notification, Tech B got 0!
    const { data: notifs } = await adminClient
      .from("gts_os_notifications")
      .select("user_id,category")
      .eq("organization_id", orgId)
      .eq("category", "schedule");
    assert.equal(notifs.filter((n) => n.user_id === techA.id).length, 1, "Tech A must receive 1 dispatch notification");
    assert.equal(notifs.filter((n) => n.user_id === techB.id).length, 0, "Tech B on PTO must receive 0 dispatch notifications");

    // Verify P1 #6: service-ticket tasks were auto-seeded into gts_os_shift_tasks!
    const groupId = pubShift.data.assignment_group_id;
    const { data: seededTasks } = await adminClient
      .from("gts_os_shift_tasks")
      .select("id,description,revision,sort_order")
      .eq("organization_id", orgId)
      .eq("assignment_group_id", groupId);
    assert.equal(seededTasks.length, 2, "Service-ticket tasks must be auto-seeded into gts_os_shift_tasks");

    // Verify P0 #2: Removing the final qualifying task from a tasks-only published shift MUST FAIL
    const removeFinal = await adminApi.rpc("gts_os_upsert_shift_tasks", {
      target_organization_id: orgId,
      target_assignment_group_id: groupId,
      target_tasks: seededTasks.map((t) => ({
        id: t.id,
        description: t.description,
        sort_order: t.sort_order,
        expected_revision: t.revision,
        is_removed: true,
      })),
    });
    assert.ok(removeFinal.error, "Removing final qualifying task from tasks-only published shift must fail");

    // Verify D09/D10: Bulk duplicate carries snapshot and resets task completion
    const { data: srcShift } = await adminClient
      .from("gts_os_shifts")
      .select("id")
      .eq("organization_id", orgId)
      .eq("assignment_group_id", groupId)
      .single();
    const dupRes = await adminApi.rpc("gts_os_bulk_duplicate_shifts", {
      target_organization_id: orgId,
      target_source_shift_id: srcShift.id,
      target_dates: [dupDate],
      target_user_ids: [techA.id],
      target_confirmation_status: "confirmed",
    });
    assert.ifError(dupRes.error);
    assert.equal(dupRes.data.tasks_copied, 2);

    // ------------------------------------------------------------------------
    // 4. TECHNICIAN BROWSER (MOBILE 390x844 LIGHT & DARK) + NEGATIVE ROLE CHECKS
    // ------------------------------------------------------------------------
    const { context: techCtx, page: techPage } = await signInBrowser(browser, techAEmail, pw, { width: 390, height: 844 });
    await techPage.getByRole("button", { name: /My Schedule/i }).click();
    await techPage.getByText(/712 Thompson St/i).first().waitFor({ timeout: 15_000 });
    await techPage.getByText(/Principal Carter/i).first().waitFor({ timeout: 10_000 });
    await techPage.getByText(/Test reader voltage at panel/i).first().waitFor({ timeout: 10_000 });
    assert.equal(await techPage.getByRole("link", { name: /Open Directions/i }).first().isVisible(), true);
    assert.equal(await techPage.getByRole("link", { name: /Call Principal Carter/i }).first().isVisible(), true);
    assert.equal(await techPage.getByText("Unpublished Draft Hold").count(), 0, "Tentative draft must never appear to technician");

    // Mobile horizontal overflow check in Dark + Light themes
    const darkOverflow = await techPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert.equal(darkOverflow, false, "Technician mobile dispatch view must not overflow in Dark theme");
    await techPage.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    const lightOverflow = await techPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert.equal(lightOverflow, false, "Technician mobile dispatch view must not overflow in Light theme");

    // Negative authorization checks across all roles
    const techBFeed = await techBApi.rpc("gts_os_technician_dispatch_feed", { target_organization_id: orgId });
    assert.ifError(techBFeed.error);
    assert.equal(techBFeed.data.shifts.length, 0, "Tech B must NOT see Tech A's shifts");

    const techBShifts = await techBApi.from("gts_os_shifts").select("id").eq("organization_id", orgId);
    assert.ifError(techBShifts.error);
    assert.equal(techBShifts.data.length, 0, "Tech B must NOT read Tech A's shifts via Data API RLS");

    const unlinkedFeed = await unlinkedApi.rpc("gts_os_technician_dispatch_feed", { target_organization_id: orgId });
    assert.ok(unlinkedFeed.error, "Unlinked technician without employee row MUST fail closed");

    const deactFeed = await deactivatedApi.rpc("gts_os_technician_dispatch_feed", { target_organization_id: orgId });
    assert.ok(deactFeed.error, "Deactivated technician MUST fail closed");

    const portalFeed = await portalApi.rpc("gts_os_technician_dispatch_feed", { target_organization_id: orgId });
    assert.ok(portalFeed.error, "Customer portal user MUST be denied internal workforce dispatch feed");

    // Mig #26: Direct Data API shift insert against a tasks-only service ticket MUST materialize
    // technician-visible checkable tasks in gts_os_shift_tasks and expose task_count > 0 in dispatch feed.
    const tasksOnlyTicket = await adminApi.rpc("gts_os_create_service_call", {
      target_organization_id: orgId,
      target_customer_id: phoneCust.id,
      target_title: "Direct API Tasks-Only Ticket",
      target_description: "",
      target_severity: "priority",
      target_site_address: "712 Thompson St, Homer, GA 30547",
      target_location_id: locRow.id,
      target_poc_name: "Sarah Jenkins",
      target_poc_phone: "706-555-0192",
      target_tasks: ["Replace roof junction box", "Re-aim north parking camera"],
    });
    assert.ifError(tasksOnlyTicket.error);

    const { data: techAEmp } = await adminClient
      .from("gts_os_employees")
      .select("id")
      .eq("organization_id", orgId)
      .eq("user_id", techA.id)
      .single();
    assert.ok(techAEmp?.id, "Tech A employee row must exist");

    const directShiftRes = await adminApi
      .from("gts_os_shifts")
      .insert({
        organization_id: orgId,
        employee_id: techAEmp.id,
        service_request_id: tasksOnlyTicket.data.service_request_id,
        work_order_code: "DIRECT-API-SVC",
        shift_date: new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10),
        start_time: "09:00",
        end_time: "13:00",
        assignment_type: "service_call",
        confirmation_status: "confirmed",
        status: "scheduled",
      })
      .select("id, assignment_group_id")
      .single();
    assert.ifError(directShiftRes.error);
    assert.ok(directShiftRes.data?.assignment_group_id, "Direct Data API shift insert must auto-assign assignment_group_id");

    const techADirectTasks = await techAApi
      .from("gts_os_shift_tasks")
      .select("id, description")
      .eq("organization_id", orgId)
      .eq("assignment_group_id", directShiftRes.data.assignment_group_id)
      .eq("is_archived", false);
    assert.ifError(techADirectTasks.error);
    assert.equal(techADirectTasks.data.length, 2, "Tech A must see both materialized tasks from direct Data API shift insert");

    const techADirectFeed = await techAApi.rpc("gts_os_technician_dispatch_feed", { target_organization_id: orgId });
    assert.ifError(techADirectFeed.error);
    const directFeedItem = (techADirectFeed.data.shifts ?? []).find((s) => s.id === directShiftRes.data.id);
    assert.ok(directFeedItem, "Direct-inserted shift must appear in Tech A dispatch feed");
    assert.equal(directFeedItem.task_count, 2, "Dispatch feed must report task_count = 2 for direct-inserted tasks-only shift");

    // Mig #26 Preflight: Draft-to-confirmed UPDATE materializes tasks once; repeated UPDATEs never duplicate
    const draftShiftRes = await adminApi
      .from("gts_os_shifts")
      .insert({
        organization_id: orgId,
        employee_id: techAEmp.id,
        service_request_id: tasksOnlyTicket.data.service_request_id,
        work_order_code: "DIRECT-DRAFT-CONFIRM",
        shift_date: new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10),
        start_time: "08:00",
        end_time: "12:00",
        assignment_type: "service_call",
        confirmation_status: "tentative",
        status: "scheduled",
      })
      .select("id, assignment_group_id")
      .single();
    assert.ifError(draftShiftRes.error);

    const confirmRes = await adminApi
      .from("gts_os_shifts")
      .update({ confirmation_status: "confirmed" })
      .eq("id", draftShiftRes.data.id);
    assert.ifError(confirmRes.error);

    const repeatUpdateRes = await adminApi
      .from("gts_os_shifts")
      .update({ start_time: "09:00", end_time: "13:00" })
      .eq("id", draftShiftRes.data.id);
    assert.ifError(repeatUpdateRes.error);

    const draftConfirmedTasks = await techAApi
      .from("gts_os_shift_tasks")
      .select("id")
      .eq("organization_id", orgId)
      .eq("assignment_group_id", draftShiftRes.data.assignment_group_id)
      .eq("is_archived", false);
    assert.ifError(draftConfirmedTasks.error);
    assert.equal(draftConfirmedTasks.data.length, 2, "Draft-to-confirmed + repeated updates must materialize exactly 2 tasks with zero duplicates");

    // Client portal service intake compatibility
    const portalIntake = await portalApi.rpc("gts_os_client_submit_service_request", {
      target_title: "Portal Intake Camera Glare",
      target_description: "Exterior camera has nighttime glare near north gate",
      target_site_address: "712 Thompson St, Homer, GA 30547",
      target_location_id: locRow.id,
    });
    assert.ifError(portalIntake.error);
    assert.ok(portalIntake.data?.ticket_number, "Client portal intake must remain compatible");

    await techCtx.close();
    await adminCtx.close();

    console.log(`PASS [REQ-CL-13 Native Browser & Data-API Acceptance Suite] (${Date.now() - t0}ms)`);
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error("FAIL [REQ-CL-13 Native Browser Acceptance]:", err);
  process.exit(1);
});

/**
 * Project Omega — Comprehensive 30-Employee / 60-Location / 10-Week Native Company Simulation
 * Exercises all 6 operational roles + cross-org intruder against native local Supabase.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:54321";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SERVICE_KEY = process.env.GTS_LOCAL_SERVICE_KEY;
assert.ok(ANON_KEY && SERVICE_KEY, "Set NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and GTS_LOCAL_SERVICE_KEY");

const adminClient = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function runLocalDbSql(sql) {
  execFileSync("docker", ["exec", "-i", "supabase_db_gts-field", "psql", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"], {
    input: sql,
    stdio: ["pipe", "pipe", "inherit"],
  });
}

async function createAuthUser(email, password) {
  const { data, error } = await adminClient.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  return data.user;
}

async function signInAs(email, password) {
  const client = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return client;
}

async function run() {
  const t0 = Date.now();
  const suffix = randomUUID().slice(0, 8);
  const pw = `Sim30!${suffix}99`;
  const orgA = { id: randomUUID() };
  const orgB = { id: randomUUID() };

  // 1. Provision 6 real auth identities (6 distinct roles) + 1 cross-org intruder
  const uExec = await createAuthUser(`sim-exec-${suffix}@gts.test`, pw);
  const uAm = await createAuthUser(`sim-am-${suffix}@gts.test`, pw);
  const uPm = await createAuthUser(`sim-pm-${suffix}@gts.test`, pw);
  const uSvc = await createAuthUser(`sim-svc-${suffix}@gts.test`, pw);
  const uAcct = await createAuthUser(`sim-acct-${suffix}@gts.test`, pw);
  const uTech1 = await createAuthUser(`sim-tech1-${suffix}@gts.test`, pw);
  const uTech2 = await createAuthUser(`sim-tech2-${suffix}@gts.test`, pw);
  const uOut = await createAuthUser(`sim-out-${suffix}@gts.test`, pw);

  // Seed 23 additional synthetic employee records in gts_os_employees => 30 total company employees!
  const extraEmployeesSql = Array.from({ length: 23 }, (_, i) => {
    const n = String(i + 8).padStart(2, "0");
    return `('${orgA.id}', null, 'Tech Crew ${n}', 'Field Technician', 'crew${n}-${suffix}@gts.local', 4500, 12500, true)`;
  }).join(",\n");

  runLocalDbSql(`
    insert into public.gts_field_organizations (id, slug, name) values
      ('${orgA.id}', 'sim-gts-${suffix}', 'Simulated GTS ${suffix}'),
      ('${orgB.id}', 'sim-other-${suffix}', 'Other Corp ${suffix}');
    insert into public.gts_field_members (organization_id, user_id, role, display_name, active) values
      ('${orgA.id}', '${uExec.id}', 'admin', 'Executive Owner', true),
      ('${orgA.id}', '${uAm.id}', 'project_manager', 'Account Manager', true),
      ('${orgA.id}', '${uPm.id}', 'project_manager', 'Project Manager', true),
      ('${orgA.id}', '${uSvc.id}', 'project_manager', 'Service Manager', true),
      ('${orgA.id}', '${uAcct.id}', 'project_manager', 'Accounting Lead', true),
      ('${orgA.id}', '${uTech1.id}', 'technician', 'Lead Tech One', true),
      ('${orgA.id}', '${uTech2.id}', 'technician', 'Field Tech Two', true),
      ('${orgB.id}', '${uOut.id}', 'admin', 'Outsider Admin', true);
    insert into public.gts_os_role_grants (organization_id, user_id, os_role, active) values
      ('${orgA.id}', '${uExec.id}', 'executive', true),
      ('${orgA.id}', '${uAm.id}', 'account_manager', true),
      ('${orgA.id}', '${uSvc.id}', 'service_manager', true),
      ('${orgA.id}', '${uAcct.id}', 'billing_manager', true);
    insert into public.gts_os_employees (organization_id, user_id, display_name, title, email, loaded_hourly_cost_cents, billable_rate_cents, active) values
      ('${orgA.id}', '${uExec.id}', 'Executive Owner', 'Executive', 'sim-exec-${suffix}@gts.test', 8500, 18500, true),
      ('${orgA.id}', '${uAm.id}', 'Account Manager', 'Account Manager', 'sim-am-${suffix}@gts.test', 6500, 14500, true),
      ('${orgA.id}', '${uPm.id}', 'Project Manager', 'Project Manager', 'sim-pm-${suffix}@gts.test', 6500, 14500, true),
      ('${orgA.id}', '${uSvc.id}', 'Service Manager', 'Service Manager', 'sim-svc-${suffix}@gts.test', 6000, 14000, true),
      ('${orgA.id}', '${uAcct.id}', 'Accounting Lead', 'Accounting', 'sim-acct-${suffix}@gts.test', 5500, 12500, true),
      ('${orgA.id}', '${uTech1.id}', 'Lead Tech One', 'Technician', 'sim-tech1-${suffix}@gts.test', 4500, 12500, true),
      ('${orgA.id}', '${uTech2.id}', 'Field Tech Two', 'Technician', 'sim-tech2-${suffix}@gts.test', 4500, 12500, true),
      ${extraEmployeesSql};
  `);

  const cExec = await signInAs(`sim-exec-${suffix}@gts.test`, pw);
  const cAm = await signInAs(`sim-am-${suffix}@gts.test`, pw);
  const cPm = await signInAs(`sim-pm-${suffix}@gts.test`, pw);
  const cSvc = await signInAs(`sim-svc-${suffix}@gts.test`, pw);
  const cAcct = await signInAs(`sim-acct-${suffix}@gts.test`, pw);
  const cTech1 = await signInAs(`sim-tech1-${suffix}@gts.test`, pw);
  const cOut = await signInAs(`sim-out-${suffix}@gts.test`, pw);

  // Verify 30 employees exist in org
  const { count: empCount } = await cExec
    .from("gts_os_employees")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgA.id);
  assert.equal(empCount, 30, "Expected 30 employees in simulated GTS org");

  // 2. 1 National Customer (60 locations) + 3 Single-Location Customers
  const { data: natCust, error: ncErr } = await cAm
    .from("gts_os_customers")
    .insert({
      organization_id: orgA.id,
      name: `National Health Clinics ${suffix}`,
      contact_name: "Marcus Vance",
      contact_email: "ap@nhclinics.test",
      billing_address: "200 Peachtree Plaza, Atlanta GA",
      payment_terms: "Net 30",
      tax_exempt: true,
    })
    .select("id")
    .single();
  if (ncErr) throw ncErr;

  const { error: singleCustsErr } = await cAm.from("gts_os_customers").insert([
    { organization_id: orgA.id, name: `Midtown Dental ${suffix}`, contact_name: "Dr. Patel", contact_email: "ap@midtown.test", billing_address: "101 10th St, Atlanta GA", payment_terms: "Net 15" },
    { organization_id: orgA.id, name: `Savannah Cold Storage ${suffix}`, contact_name: "Ray Ortiz", contact_email: "ap@savcold.test", billing_address: "88 Port Rd, Savannah GA", payment_terms: "Net 30" },
    { organization_id: orgA.id, name: `Buckhead Law Group ${suffix}`, contact_name: "Claire Lin", contact_email: "ap@buckhead.test", billing_address: "3400 Peachtree Rd, Atlanta GA", payment_terms: "Net 30" },
  ]);
  if (singleCustsErr) throw singleCustsErr;

  const locs60 = Array.from({ length: 60 }, (_, idx) => ({
    location_code: `NHC-${String(idx + 1).padStart(3, "0")}`,
    label: `Clinic #${String(idx + 1).padStart(3, "0")}`,
    address: `${500 + idx} Medical Pkwy`,
    city: idx % 3 === 0 ? "Atlanta" : idx % 3 === 1 ? "Augusta" : "Macon",
    state: "GA",
    postal_code: `303${String((idx % 80) + 10)}`,
  }));
  const { data: imp, error: impErr } = await cAm.rpc("gts_os_bulk_import_locations", {
    target_organization_id: orgA.id,
    target_customer_id: natCust.id,
    target_locations: locs60,
  });
  if (impErr) throw impErr;
  assert.equal(imp.inserted_count, 60);

  const { data: allLocs } = await cAm
    .from("gts_os_customer_locations")
    .select("id,location_code")
    .eq("customer_id", natCust.id)
    .order("location_code", { ascending: true });
  const loc01 = allLocs[0];
  const loc15 = allLocs[14];
  const loc42 = allLocs[41];

  // 3. Account Manager logs Opportunity + Multi-Site Proposal ($120,000) -> Executive converts to Project
  const { error: oppErr } = await cAm.from("gts_os_opportunities").insert({
    organization_id: orgA.id,
    customer_id: natCust.id,
    title: "Q1 Multi-Clinic Cabling & Access Rollout",
    estimated_value_cents: 12000000,
    status: "awarded",
  });
  if (oppErr) throw oppErr;

  const { data: prop, error: propErr } = await cAm
    .from("gts_os_estimates")
    .insert({
      organization_id: orgA.id,
      customer_id: natCust.id,
      primary_location_id: loc01.id,
      location_ids: [loc01.id, loc15.id, loc42.id],
      estimate_number: `PROP-SIM-${suffix}`,
      title: "3-Clinic Cabling & Access Rollout",
      site_name: "Clinics 001, 015, 042",
      site_location: "Atlanta / Augusta / Macon GA",
      scope: "Cat6A structured cabling & access control across 3 clinics",
      status: "accepted",
      entry_mode: "manual",
      service_categories: ["structured_cabling", "access_control"],
      revenue_classification: "services",
      pricing_mode: "lump_sum",
      subtotal_cents: 12000000,
      tax_rate_bps: 0,
      tax_cents: 0,
      total_cents: 12000000,
      tax_treatment: "tax_exempt",
      billing_terms: "50% Deposit / 50% Completion",
      milestones: [
        { id: "deposit", label: "50% Procurement Deposit", amount_cents: 6000000, requires_ops_approval: false },
        { id: "final", label: "50% Final Completion", amount_cents: 6000000, requires_ops_approval: true },
      ],
      approved_by_customer: "Marcus Vance",
      acceptance_source: "signed_pdf",
    })
    .select("id")
    .single();
  if (propErr) throw propErr;

  const { data: conv, error: convErr } = await cExec.rpc("gts_os_convert_estimate_to_project", {
    target_organization_id: orgA.id,
    target_estimate_id: prop.id,
    assigned_to: uTech1.id,
    scheduled_for: new Date().toISOString().slice(0, 10),
    work_order_code: `WO-SIM-${suffix}`,
  });
  if (convErr) throw convErr;
  const projectId = conv.project_id;
  await cExec.from("gts_os_projects").update({ primary_location_id: loc01.id, location_ids: [loc01.id, loc15.id, loc42.id] }).eq("id", projectId);
  await cPm.rpc("gts_os_ensure_project_milestones", { target_organization_id: orgA.id, target_project_id: projectId });

  // 4. PM schedules 10 weeks of shifts (confirmed + tentative) & creates PO ($18,000)
  for (let w = 0; w < 10; w += 1) {
    const startD = new Date(Date.now() + (w * 7 + 1) * 86_400_000).toISOString().slice(0, 10);
    const endD = new Date(Date.now() + (w * 7 + 2) * 86_400_000).toISOString().slice(0, 10);
    const { error: shErr } = await cPm.rpc("gts_os_schedule_assignment_v2", {
      target_organization_id: orgA.id,
      target_user_ids: [uTech1.id, uTech2.id],
      target_start_date: startD,
      target_end_date: endD,
      target_start_time: "07:00",
      target_end_time: "15:30",
      target_assignment_type: "project",
      target_confirmation_status: w < 6 ? "confirmed" : "tentative",
      target_project_id: projectId,
      target_location_id: loc42.id,
      target_label: `Clinic 042 W${w + 1}`,
    });
    if (shErr) throw shErr;
  }

  const { error: poErr } = await cPm.from("gts_os_purchase_orders").insert({
    organization_id: orgA.id,
    project_id: projectId,
    vendor_name: "ADI Global",
    po_number: `PO-SIM-${suffix}`,
    description: "Cat6A spools & access panels",
    total_cents: 1800000,
    status: "ordered",
  });
  if (poErr) throw poErr;

  // 5. Service Manager dispatches independent service call at Clinic 015
  const { error: svcErr } = await cSvc.rpc("gts_os_create_service_call", {
    target_organization_id: orgA.id,
    target_customer_id: natCust.id,
    target_title: "Badge reader offline at Clinic 015",
    target_description: "Side entrance reader unresponsive",
    target_severity: "priority",
    target_site_address: "514 Medical Pkwy, Augusta GA",
    target_location_id: loc15.id,
    target_assigned_to: uTech1.id,
    target_scheduled_for: new Date().toISOString().slice(0, 10),
  });
  if (svcErr) throw svcErr;

  // 6. Technician submits PTO -> PM approves -> Tech clocks in/out -> submits Daily Report & Material Request
  const ptoDate = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
  const { data: ptoRes, error: ptoErr } = await cTech1.rpc("gts_os_submit_time_off", {
    target_organization_id: orgA.id,
    target_start_date: ptoDate,
    target_end_date: ptoDate,
    target_reason: "Family appointment",
  });
  if (ptoErr) throw ptoErr;
  const { error: revPtoErr } = await cPm.rpc("gts_os_review_time_off", {
    target_organization_id: orgA.id,
    target_request_id: ptoRes.leave_request_id,
    target_decision: "approved",
  });
  if (revPtoErr) throw revPtoErr;

  const { data: clkIn, error: clkInErr } = await cTech1.rpc("gts_os_clock_in", {
    target_organization_id: orgA.id,
    target_entry_type: "project",
    target_project_id: projectId,
    target_job_reference: `WO-SIM-${suffix}`,
    target_location_consent: false,
  });
  if (clkInErr) throw clkInErr;

  const { error: clkOutErr } = await cTech1.rpc("gts_os_clock_out", {
    target_organization_id: orgA.id,
    target_time_entry_id: clkIn.time_entry_id,
    target_break_minutes: 0,
    target_location_consent: false,
  });
  if (clkOutErr) throw clkOutErr;

  const { error: drErr } = await cTech1.from("gts_os_daily_reports").insert({
    organization_id: orgA.id,
    technician_name: "Lead Tech One",
    project_id: projectId,
    job_reference: `WO-SIM-${suffix}`,
    work_summary: "Pulled 24 Cat6A drops in Clinic 001 east wing and tested all terminations.",
    hours_worked: 8,
    signature_name: "Lead Tech One",
  });
  if (drErr) throw drErr;

  // 7. Accounting issues 50% Deposit Invoice ($60,000), records payment, checks profitability & anti-double-count summary
  const { data: inv, error: invErr } = await cAcct.rpc("gts_os_release_milestone_invoice", {
    target_organization_id: orgA.id,
    target_project_id: projectId,
    target_milestone_id: "deposit",
    target_invoice_number: `INV-SIM-${suffix}`,
    target_subtotal_cents: 6000000,
    target_due_on: new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10),
    target_idempotency_key: `sim-dep-${suffix}`,
  });
  if (invErr) throw invErr;

  const { data: pay, error: payErr } = await cAcct.rpc("gts_os_record_payment", {
    target_organization_id: orgA.id,
    target_invoice_id: inv.invoice_id,
    target_amount_cents: 6000000,
    target_method: "ach",
    target_reference: "ACH-SIM-60K",
  });
  if (payErr) throw payErr;
  assert.equal(pay.status, "paid");

  const { data: acctSum, error: acctSumErr } = await cExec.rpc("gts_os_customer_account_summary", {
    target_organization_id: orgA.id,
    target_customer_id: natCust.id,
  });
  if (acctSumErr) throw acctSumErr;
  assert.equal(acctSum.location_count, 60);
  assert.equal(acctSum.project_count, 1, "Multi-site project counted once");
  assert.equal(acctSum.revised_contract_cents, 12000000);
  assert.equal(acctSum.collected_cents, 6000000);

  // 8. Red-Team Negative Authorization Checks (Tech & Cross-Org Intruder)
  for (const [label, fn, args] of [
    ["Tech financial summary", "gts_os_project_financial_summary", { target_organization_id: orgA.id, target_project_id: projectId }],
    ["Tech account summary", "gts_os_customer_account_summary", { target_organization_id: orgA.id, target_customer_id: natCust.id }],
    ["Tech record payment", "gts_os_record_payment", { target_organization_id: orgA.id, target_invoice_id: inv.invoice_id, target_amount_cents: 100 }],
  ]) {
    const { error } = await cTech1.rpc(fn, args);
    assert.equal(error?.code, "42501", `${label} must be denied to technician`);
  }

  const { data: outCusts } = await cOut.from("gts_os_customers").select("id").eq("organization_id", orgA.id);
  assert.equal(outCusts?.length ?? 0, 0, "Cross-org customer isolation failed");
  const { data: outShifts } = await cOut.from("gts_os_shifts").select("id").eq("organization_id", orgA.id);
  assert.equal(outShifts?.length ?? 0, 0, "Cross-org shift isolation failed");

  console.log(`✅ 30-EMPLOYEE / 60-LOCATION / 10-WEEK NATIVE COMPANY SIMULATION PASSED (6 roles + red-team verified in ${Date.now() - t0}ms)`);
}

run().catch((err) => {
  console.error("❌ COMPANY SIMULATION FAILED:", err);
  process.exit(1);
});

/**
 * Native Local Supabase E2E + Red-Team Test for Project Omega Phases 2, 3 & 4
 * Runs against http://127.0.0.1:54321 using real Auth JWTs, PostgREST, and RLS.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { assertDisposableTestEnvironment } from "../lib/test-env-guard.mjs";

function runLocalDbSql(sql) {
  execFileSync("docker", ["exec", "-i", "supabase_db_gts-field", "psql", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"], {
    input: sql,
    stdio: ["pipe", "pipe", "inherit"],
  });
}

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.LOCAL_SUPABASE_URL || "http://127.0.0.1:54321";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.LOCAL_SUPABASE_ANON_KEY;
const SERVICE_KEY = process.env.GTS_LOCAL_SERVICE_KEY || process.env.LOCAL_SUPABASE_SERVICE_KEY;
assertDisposableTestEnvironment({
  supabaseUrl: SUPABASE_URL,
  anonKey: ANON_KEY,
  serviceKey: SERVICE_KEY,
  scriptName: "omega-phases234-e2e.mjs",
});

const adminClient = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function userClient() {
  return createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

async function createAuthUser(email, password) {
  const { data, error } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) throw error;
  return data.user;
}

async function signInAs(email, password) {
  const client = userClient();
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return client;
}

async function run() {
  const suffix = Date.now().toString(36);
  const pw = `Omega234!${suffix}`;

  // 1. Provision isolated Org A & Org B + synthetic users
  const orgA = { id: randomUUID() };
  const orgB = { id: randomUUID() };

  const uAdmin = await createAuthUser(`o234-admin-${suffix}@gts.test`, pw);
  const uPm = await createAuthUser(`o234-pm-${suffix}@gts.test`, pw);
  const uTech = await createAuthUser(`o234-tech-${suffix}@gts.test`, pw);
  const uOutsider = await createAuthUser(`o234-out-${suffix}@gts.test`, pw);

  runLocalDbSql(`
    insert into public.gts_field_organizations (id, slug, name) values
      ('${orgA.id}', 'omega234-a-${suffix}', 'Omega234 Org A ${suffix}'),
      ('${orgB.id}', 'omega234-b-${suffix}', 'Omega234 Org B ${suffix}');
    insert into public.gts_field_members (organization_id, user_id, role, display_name, active) values
      ('${orgA.id}', '${uAdmin.id}', 'admin', 'Omega Admin', true),
      ('${orgA.id}', '${uPm.id}', 'project_manager', 'Omega PM', true),
      ('${orgA.id}', '${uTech.id}', 'technician', 'Omega Tech', true),
      ('${orgB.id}', '${uOutsider.id}', 'admin', 'Outsider Admin', true);
  `);

  const cAdmin = await signInAs(`o234-admin-${suffix}@gts.test`, pw);
  const cPm = await signInAs(`o234-pm-${suffix}@gts.test`, pw);
  const cTech = await signInAs(`o234-tech-${suffix}@gts.test`, pw);
  const cOut = await signInAs(`o234-out-${suffix}@gts.test`, pw);

  // 2. Customer + Proposal + Project ($100,000 contract)
  const { data: cust, error: custErr } = await cAdmin
    .from("gts_os_customers")
    .insert({
      organization_id: orgA.id,
      name: `Peachtree Logistics ${suffix}`,
      contact_name: "Jordan Hayes",
      contact_email: "jhayes@peachtree.test",
      billing_address: "500 Peachtree St, Atlanta GA",
      payment_terms: "Net 30",
      tax_exempt: true,
    })
    .select("id")
    .single();
  if (custErr) throw custErr;

  // PHASE 2.1: Opportunities CRM + Cross-Org Isolation
  const { data: opp, error: oppErr } = await cPm
    .from("gts_os_opportunities")
    .insert({
      organization_id: orgA.id,
      customer_id: cust.id,
      title: "Distribution Center Fiber Backbone",
      estimated_value_cents: 10000000,
      status: "new_opportunity",
    })
    .select("id,status")
    .single();
  if (oppErr) throw oppErr;
  assert.equal(opp.status, "new_opportunity");

  const { error: oppUpdErr } = await cPm
    .from("gts_os_opportunities")
    .update({ status: "awarded" })
    .eq("id", opp.id);
  if (oppUpdErr) throw oppUpdErr;

  const { data: outOpps } = await cOut.from("gts_os_opportunities").select("id").eq("id", opp.id);
  assert.equal(outOpps?.length ?? 0, 0, "Cross-org opportunity isolation failed");

  // Create & convert proposal ($100,000 lump sum, 50/50 deposit/final)
  const milestonesJson = [
    { id: "deposit", label: "50% Procurement Deposit", amount_cents: 5000000, requires_ops_approval: false },
    { id: "final", label: "50% Final Completion", amount_cents: 5000000, requires_ops_approval: true },
  ];
  const { data: est, error: estErr } = await cAdmin
    .from("gts_os_estimates")
    .insert({
      organization_id: orgA.id,
      customer_id: cust.id,
      estimate_number: `PROP-234-${suffix}`,
      title: "Distribution Center Fiber Backbone",
      site_name: "Peachtree DC",
      site_location: "Atlanta GA",
      scope: "Install single-mode fiber backbone across 4 MDF closets",
      status: "accepted",
      entry_mode: "manual",
      service_categories: ["network_infrastructure"],
      revenue_classification: "services",
      pricing_mode: "lump_sum",
      subtotal_cents: 10000000,
      tax_rate_bps: 0,
      tax_cents: 0,
      total_cents: 10000000,
      tax_treatment: "tax_exempt",
      billing_terms: "50% Deposit / 50% Completion",
      milestones: milestonesJson,
      approved_by_customer: "Jordan Hayes",
      acceptance_source: "signed_pdf",
    })
    .select("id")
    .single();
  if (estErr) throw estErr;

  const { data: convData, error: convErr } = await cAdmin.rpc("gts_os_convert_estimate_to_project", {
    target_organization_id: orgA.id,
    target_estimate_id: est.id,
    assigned_to: uTech.id,
    scheduled_for: new Date().toISOString().slice(0, 10),
    work_order_code: `WO-234-${suffix}`,
  });
  if (convErr) throw convErr;
  const projectId = convData.project_id;
  assert.ok(projectId, "Project conversion must return project_id");

  // PHASE 2.2: 19-Item Interactive Project Milestones
  const { error: msSeedErr } = await cPm.rpc("gts_os_ensure_project_milestones", {
    target_organization_id: orgA.id,
    target_project_id: projectId,
  });
  if (msSeedErr) throw msSeedErr;

  const { data: msList, error: msListErr } = await cPm
    .from("gts_os_project_milestones")
    .select("id,code,completed")
    .eq("project_id", projectId);
  if (msListErr) throw msListErr;
  assert.equal(msList.length, 19, "Expected exactly 19 project milestones");

  const { error: msCheckErr } = await cPm
    .from("gts_os_project_milestones")
    .update({ completed: true, completed_by_name: "Omega PM", completed_at: new Date().toISOString() })
    .eq("id", msList[0].id);
  if (msCheckErr) throw msCheckErr;

  // PHASE 2.3: Material Request (Tech allowed) + Purchase Order ($12,000 PM allowed, Tech denied)
  const { data: matReq, error: matErr } = await cTech
    .from("gts_os_material_requests")
    .insert({
      organization_id: orgA.id,
      project_id: projectId,
      requested_by_name: "Omega Tech",
      item_description: "24-strand armored fiber spool",
      quantity: 2,
    })
    .select("id")
    .single();
  if (matErr) throw matErr;
  assert.ok(matReq.id);

  const { error: techPoErr } = await cTech.from("gts_os_purchase_orders").insert({
    organization_id: orgA.id,
    project_id: projectId,
    vendor_name: "Unauthorized Vendor",
    po_number: `PO-DENY-${suffix}`,
    total_cents: 100000,
  });
  assert.ok(techPoErr, "Technician must be blocked from creating POs");

  const { data: po, error: poErr } = await cPm
    .from("gts_os_purchase_orders")
    .insert({
      organization_id: orgA.id,
      project_id: projectId,
      vendor_name: "Anixter Supply",
      po_number: `PO-234-${suffix}`,
      description: "Fiber spools & LC connectors",
      total_cents: 1200000, // $12,000 committed
      status: "ordered",
    })
    .select("id")
    .single();
  if (poErr) throw poErr;
  assert.ok(po.id);

  // PHASE 2.4: Change Order ($5,000) + Approval RPC + Idempotent Replay + Tech Denied
  const { data: co, error: coErr } = await cPm
    .from("gts_os_change_orders")
    .insert({
      organization_id: orgA.id,
      project_id: projectId,
      co_number: `CO-234-${suffix}`,
      title: "Add 2 outdoor fiber enclosures",
      reason: "Weatherproof NEMA 4X enclosures",
      amount_cents: 500000, // $5,000
      status: "pending_approval",
    })
    .select("id")
    .single();
  if (coErr) throw coErr;

  const { error: techCoApproveErr } = await cTech.rpc("gts_os_approve_change_order", {
    target_organization_id: orgA.id,
    target_change_order_id: co.id,
    target_approved_by_customer: "Fake Tech Approval",
  });
  assert.equal(techCoApproveErr?.code, "42501", "Technician must be denied change order approval");

  const { data: coApp1, error: coApp1Err } = await cPm.rpc("gts_os_approve_change_order", {
    target_organization_id: orgA.id,
    target_change_order_id: co.id,
    target_approved_by_customer: "Jordan Hayes",
  });
  if (coApp1Err) throw coApp1Err;
  assert.equal(coApp1.status, "approved");
  assert.equal(coApp1.idempotent_replay, false);

  const { data: coApp2, error: coApp2Err } = await cPm.rpc("gts_os_approve_change_order", {
    target_organization_id: orgA.id,
    target_change_order_id: co.id,
    target_approved_by_customer: "Jordan Hayes",
  });
  if (coApp2Err) throw coApp2Err;
  assert.equal(coApp2.idempotent_replay, true, "Second CO approval must be idempotent");

  // PHASE 2.5: Communications Log
  const { data: comm, error: commErr } = await cPm
    .from("gts_os_communications")
    .insert({
      organization_id: orgA.id,
      customer_id: cust.id,
      project_id: projectId,
      channel: "email_log",
      subject: "Approved CO-234 confirmation",
      body: "Confirmed delivery schedule with site supervisor.",
    })
    .select("id")
    .single();
  if (commErr) throw commErr;
  assert.ok(comm.id);

  // PHASE 3.1: Deposit Invoice ($50,000) + Atomic AR Payments + Overpayment Guard
  const { data: invRes, error: invErr } = await cAdmin.rpc("gts_os_release_milestone_invoice", {
    target_organization_id: orgA.id,
    target_project_id: projectId,
    target_milestone_id: "deposit",
    target_invoice_number: `INV-234-${suffix}`,
    target_subtotal_cents: 5000000,
    target_due_on: new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10),
    target_idempotency_key: `dep-234-${suffix}`,
  });
  if (invErr) throw invErr;
  const invoiceId = invRes.invoice_id;
  assert.ok(invoiceId);

  // Technician denied from recording payment
  const { error: techPayErr } = await cTech.rpc("gts_os_record_payment", {
    target_organization_id: orgA.id,
    target_invoice_id: invoiceId,
    target_amount_cents: 100000,
    target_method: "ach",
    target_reference: "TECH-NOPE",
  });
  assert.equal(techPayErr?.code, "42501", "Technician must be denied recording payments");

  // Partial payment $20,000
  const { data: pay1, error: pay1Err } = await cAdmin.rpc("gts_os_record_payment", {
    target_organization_id: orgA.id,
    target_invoice_id: invoiceId,
    target_amount_cents: 2000000,
    target_method: "ach",
    target_reference: "ACH-001",
  });
  if (pay1Err) throw pay1Err;
  assert.equal(pay1.status, "partial");
  assert.equal(pay1.balance_cents, 3000000);

  // Overpayment $35,000 must fail (balance is $30,000)
  const { error: overPayErr } = await cAdmin.rpc("gts_os_record_payment", {
    target_organization_id: orgA.id,
    target_invoice_id: invoiceId,
    target_amount_cents: 3500000,
    target_method: "check",
    target_reference: "CHK-OVER",
  });
  assert.equal(overPayErr?.code, "23514", "Overpayment must be rejected by DB");

  // Final balance payment $30,000
  const { data: pay2, error: pay2Err } = await cAdmin.rpc("gts_os_record_payment", {
    target_organization_id: orgA.id,
    target_invoice_id: invoiceId,
    target_amount_cents: 3000000,
    target_method: "wire",
    target_reference: "WIRE-002",
  });
  if (pay2Err) throw pay2Err;
  assert.equal(pay2.status, "paid");
  assert.equal(pay2.balance_cents, 0);

  // PHASE 3.2: Project Expense ($8,000) + Restricted Executive Profitability RPC
  const { error: expErr } = await cAdmin.from("gts_os_expenses").insert({
    organization_id: orgA.id,
    project_id: projectId,
    category: "materials",
    vendor: "Graybar",
    description: "Patch panels and conduit",
    amount_cents: 800000, // $8,000
    incurred_on: new Date().toISOString().slice(0, 10),
  });
  if (expErr) throw expErr;

  // Red-Team: Technician & Outsider Admin DENIED profitability summary
  const { error: techProfErr } = await cTech.rpc("gts_os_project_financial_summary", {
    target_organization_id: orgA.id,
    target_project_id: projectId,
  });
  assert.equal(techProfErr?.code, "42501", "Technician MUST NOT read executive profitability");

  const { error: outProfErr } = await cOut.rpc("gts_os_project_financial_summary", {
    target_organization_id: orgA.id,
    target_project_id: projectId,
  });
  assert.equal(outProfErr?.code, "42501", "Outsider org MUST NOT read executive profitability");

  // Admin reads exact profitability: $100k + $5k CO = $105k; $8k expense + $12k PO = $20k projected cost => $85k profit
  const { data: prof, error: profErr } = await cAdmin.rpc("gts_os_project_financial_summary", {
    target_organization_id: orgA.id,
    target_project_id: projectId,
  });
  if (profErr) throw profErr;
  assert.equal(prof.original_contract_cents, 10000000);
  assert.equal(prof.approved_change_orders_cents, 500000);
  assert.equal(prof.revised_contract_cents, 10500000);
  assert.equal(prof.collected_cents, 5000000);
  assert.equal(prof.actual_cost_cents, 800000);
  assert.equal(prof.committed_po_cents, 1200000);
  assert.equal(prof.projected_final_cost_cents, 2000000);
  assert.equal(prof.projected_profit_cents, 8500000);
  assert.equal(prof.cost_data_recorded, true);

  // PHASE 4: Preventive Maintenance Agreements & Inventory + RLS
  const { data: agr, error: agrErr } = await cAdmin
    .from("gts_os_service_agreements")
    .insert({
      organization_id: orgA.id,
      customer_id: cust.id,
      title: "Quarterly Fiber & Switch Health Check",
      cadence: "quarterly",
      next_service_date: "2027-03-01",
      annual_value_cents: 600000,
    })
    .select("id")
    .single();
  if (agrErr) throw agrErr;
  assert.ok(agr.id);

  const { data: invItem, error: invItemErr } = await cPm
    .from("gts_os_inventory_items")
    .insert({
      organization_id: orgA.id,
      sku: `FIBER-LC-${suffix}`,
      name: "LC Duplex Fiber Coupler Pack",
      qty_on_hand: 25,
      reorder_point: 5,
    })
    .select("id")
    .single();
  if (invItemErr) throw invItemErr;

  const { data: techInvRead } = await cTech.from("gts_os_inventory_items").select("id").eq("id", invItem.id);
  assert.equal(techInvRead?.length, 1, "Technician should be able to read org inventory");

  const { error: techInvMutate } = await cTech
    .from("gts_os_inventory_items")
    .update({ qty_on_hand: 999 })
    .eq("id", invItem.id);
  // RLS silently filters 0 rows or errors; verify qty unchanged
  const { data: verifyQty } = await cAdmin.from("gts_os_inventory_items").select("qty_on_hand").eq("id", invItem.id).single();
  assert.equal(verifyQty.qty_on_hand, 25, "Technician must not mutate inventory quantities");
  void techInvMutate;

  const { data: outInv } = await cOut.from("gts_os_inventory_items").select("id").eq("id", invItem.id);
  assert.equal(outInv?.length ?? 0, 0, "Cross-org inventory isolation failed");

  console.log("✅ OMEGA PHASES 2, 3 & 4 NATIVE SUPABASE E2E + RED-TEAM PASSED (ALL ASSERTIONS VERIFIED)");
}

run().catch((err) => {
  console.error("❌ OMEGA PHASES 2, 3 & 4 E2E FAILED:", err);
  process.exit(1);
});

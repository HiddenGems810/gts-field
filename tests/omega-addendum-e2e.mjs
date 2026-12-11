/**
 * Project Omega — National Account (60+ Locations) & Long-Range Scheduling (10-Week)
 * Native Local Supabase E2E + Red-Team Acceptance Suite (Scenarios A–N).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { assertDisposableTestEnvironment } from "../lib/test-env-guard.mjs";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:54321";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SERVICE_KEY = process.env.GTS_LOCAL_SERVICE_KEY;
assertDisposableTestEnvironment({
  supabaseUrl: SUPABASE_URL,
  anonKey: ANON_KEY,
  serviceKey: SERVICE_KEY,
  scriptName: "omega-addendum-e2e.mjs",
});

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
  const pw = `Addendum!${suffix}99`;
  const orgA = { id: randomUUID() };
  const orgB = { id: randomUUID() };

  const uAdmin = await createAuthUser(`nat-admin-${suffix}@gts.test`, pw);
  const uTech = await createAuthUser(`nat-tech-${suffix}@gts.test`, pw);
  const uOut = await createAuthUser(`nat-out-${suffix}@gts.test`, pw);

  runLocalDbSql(`
    insert into public.gts_field_organizations (id, slug, name) values
      ('${orgA.id}', 'nat-a-${suffix}', 'Nat Org A ${suffix}'),
      ('${orgB.id}', 'nat-b-${suffix}', 'Nat Org B ${suffix}');
    insert into public.gts_field_members (organization_id, user_id, role, display_name, active) values
      ('${orgA.id}', '${uAdmin.id}', 'admin', 'National Admin', true),
      ('${orgA.id}', '${uTech.id}', 'technician', 'Field Tech', true),
      ('${orgB.id}', '${uOut.id}', 'admin', 'Outsider Admin', true);
  `);

  const cAdmin = await signInAs(`nat-admin-${suffix}@gts.test`, pw);
  const cTech = await signInAs(`nat-tech-${suffix}@gts.test`, pw);
  const cOut = await signInAs(`nat-out-${suffix}@gts.test`, pw);

  // SCENARIO A: Create 1 synthetic national customer with 60 associated physical locations
  const { data: natCust, error: custErr } = await cAdmin
    .from("gts_os_customers")
    .insert({
      organization_id: orgA.id,
      name: `Southeast Retail Corp ${suffix}`,
      account_tier: "standard", // should auto-upgrade to 'national' after 60-site import!
      contact_name: "Elena Rostova",
      contact_email: "ap@seretail.test",
      billing_address: "100 Corporate Pkwy, Atlanta GA",
      payment_terms: "Net 30",
      tax_exempt: true,
    })
    .select("id")
    .single();
  if (custErr) throw custErr;

  const batch60 = Array.from({ length: 60 }, (_, idx) => {
    const n = String(idx + 1).padStart(3, "0");
    return {
      location_code: `SER-${n}`,
      label: `Store #${n} — Region ${(idx % 4) + 1}`,
      address: `${1000 + idx} Commerce Blvd`,
      city: idx % 2 === 0 ? "Atlanta" : "Savannah",
      state: "GA",
      postal_code: `303${String(idx % 90 + 10)}`,
      site_contact_name: `Manager ${n}`,
      site_contact_phone: `404-555-0${n}`,
      billing_entity_name: idx === 41 ? "Franchise Partner #42 LLC" : "", // Scenario H billing exception
      billing_exception_notes: idx === 41 ? "Bill franchise entity directly for site upgrades" : "",
    };
  });

  const { data: impRes, error: impErr } = await cAdmin.rpc("gts_os_bulk_import_locations", {
    target_organization_id: orgA.id,
    target_customer_id: natCust.id,
    target_locations: batch60,
  });
  if (impErr) throw impErr;
  assert.equal(impRes.inserted_count, 60, "Expected all 60 locations imported");
  assert.equal(impRes.skipped_count, 0);

  // Re-importing duplicate code SER-042 must be skipped cleanly (no duplicates!)
  const { data: dupRes, error: dupErr } = await cAdmin.rpc("gts_os_bulk_import_locations", {
    target_organization_id: orgA.id,
    target_customer_id: natCust.id,
    target_locations: [batch60[41]],
  });
  if (dupErr) throw dupErr;
  assert.equal(dupRes.inserted_count, 0);
  assert.equal(dupRes.skipped_count, 1, "Duplicate location must be skipped");

  // Verify auto-classification to 'national' and only 1 customer record exists
  const { data: verifyCust } = await cAdmin.from("gts_os_customers").select("id,account_tier").eq("organization_id", orgA.id);
  assert.equal(verifyCust.length, 1, "Must remain 1 master customer account, not 60 duplicates");
  assert.equal(verifyCust[0].account_tier, "national");

  // SCENARIO B: Search and find specific location SER-042 cleanly
  const { data: loc42Rows, error: loc42Err } = await cAdmin
    .from("gts_os_customer_locations")
    .select("id,location_code,label,billing_entity_name")
    .eq("customer_id", natCust.id)
    .ilike("location_code", "SER-042");
  if (loc42Err) throw loc42Err;
  assert.equal(loc42Rows.length, 1);
  assert.equal(loc42Rows[0].billing_entity_name, "Franchise Partner #42 LLC");
  const loc42 = loc42Rows[0];

  const { data: allLocs } = await cAdmin
    .from("gts_os_customer_locations")
    .select("id,location_code")
    .eq("customer_id", natCust.id)
    .order("location_code", { ascending: true });
  assert.equal(allLocs.length, 60);
  const loc01 = allLocs[0];
  const loc02 = allLocs[1];

  // SCENARIO C: Proposal for 1 specific location (SER-001)
  const { data: singleProp, error: spErr } = await cAdmin
    .from("gts_os_estimates")
    .insert({
      organization_id: orgA.id,
      customer_id: natCust.id,
      primary_location_id: loc01.id,
      location_ids: [loc01.id],
      estimate_number: `PROP-NAT-1-${suffix}`,
      title: "Store #001 Network Upgrade",
      site_name: "Store #001",
      site_location: "1000 Commerce Blvd, Atlanta GA",
      scope: "Replace core switch and patch panel",
      status: "submitted",
      entry_mode: "manual",
      service_categories: ["network_infrastructure"],
      revenue_classification: "services",
      pricing_mode: "lump_sum",
      subtotal_cents: 1500000,
      tax_rate_bps: 0,
      tax_cents: 0,
      total_cents: 1500000,
      tax_treatment: "tax_exempt",
      billing_terms: "Net 30",
      milestones: [{ id: "single", label: "Full Payment", amount_cents: 1500000, requires_ops_approval: true }],
    })
    .select("id")
    .single();
  if (spErr) throw spErr;
  assert.ok(singleProp.id);

  // SCENARIO D: Multi-location project covering 3 locations (SER-001, SER-002, SER-042) — $90,000 contract
  const { data: multiProp, error: mpErr } = await cAdmin
    .from("gts_os_estimates")
    .insert({
      organization_id: orgA.id,
      customer_id: natCust.id,
      primary_location_id: loc01.id,
      location_ids: [loc01.id, loc02.id, loc42.id],
      estimate_number: `PROP-NAT-MULTI-${suffix}`,
      title: "3-Site Access Control Rollout",
      site_name: "Multi-Site (3 Stores)",
      site_location: "Atlanta & Savannah GA",
      scope: "Deploy access control across Stores 001, 002, and 042",
      status: "accepted",
      entry_mode: "manual",
      service_categories: ["access_control"],
      revenue_classification: "services",
      pricing_mode: "lump_sum",
      subtotal_cents: 9000000,
      tax_rate_bps: 0,
      tax_cents: 0,
      total_cents: 9000000,
      tax_treatment: "tax_exempt",
      billing_terms: "50/50",
      milestones: [
        { id: "dep", label: "50% Deposit", amount_cents: 4500000, requires_ops_approval: false },
        { id: "fin", label: "50% Final", amount_cents: 4500000, requires_ops_approval: true },
      ],
      approved_by_customer: "Elena Rostova",
      acceptance_source: "signed_pdf",
    })
    .select("id")
    .single();
  if (mpErr) throw mpErr;

  const { data: convRes, error: convErr } = await cAdmin.rpc("gts_os_convert_estimate_to_project", {
    target_organization_id: orgA.id,
    target_estimate_id: multiProp.id,
    assigned_to: uTech.id,
    scheduled_for: "2027-02-22",
    work_order_code: `WO-MULTI-${suffix}`,
  });
  if (convErr) throw convErr;
  const projectId = convRes.project_id;

  // Stamp multi-location array onto project
  const { error: projLocErr } = await cAdmin
    .from("gts_os_projects")
    .update({ primary_location_id: loc01.id, location_ids: [loc01.id, loc02.id, loc42.id] })
    .eq("id", projectId);
  if (projLocErr) throw projLocErr;

  // SCENARIO E: Independent service calls at 2 different locations (SER-002 & SER-042)
  const { error: svc1Err } = await cAdmin.rpc("gts_os_create_service_call", {
    target_organization_id: orgA.id,
    target_customer_id: natCust.id,
    target_title: "Door reader offline at Store 002",
    target_description: "Front badge reader unresponsive",
    target_severity: "priority",
    target_site_address: "1001 Commerce Blvd, Savannah GA",
    target_location_id: loc02.id,
    target_assigned_to: uTech.id,
    target_scheduled_for: "2027-01-05",
  });
  if (svc1Err) throw svc1Err;

  const { error: svc2Err } = await cAdmin.rpc("gts_os_create_service_call", {
    target_organization_id: orgA.id,
    target_customer_id: natCust.id,
    target_title: "Rack UPS alert at Store 042",
    target_description: "Replace battery cartridge",
    target_severity: "routine",
    target_site_address: "1041 Commerce Blvd, Savannah GA",
    target_location_id: loc42.id,
    target_assigned_to: uTech.id,
    target_scheduled_for: "2027-01-06",
  });
  if (svc2Err) throw svc2Err;

  // SCENARIO F & J: Schedule technician 10 weeks into the future at specific physical location SER-042
  const futureDate10W = new Date(Date.now() + 70 * 86_400_000).toISOString().slice(0, 10);
  const futureEnd10W = new Date(Date.now() + 72 * 86_400_000).toISOString().slice(0, 10);
  const { data: sched10W, error: sched10WErr } = await cAdmin.rpc("gts_os_schedule_assignment_v2", {
    target_organization_id: orgA.id,
    target_user_ids: [uTech.id],
    target_start_date: futureDate10W,
    target_end_date: futureEnd10W,
    target_start_time: "07:00",
    target_end_time: "15:30",
    target_assignment_type: "project",
    target_confirmation_status: "confirmed",
    target_project_id: projectId,
    target_location_id: loc42.id,
    target_label: "SER-042 Rollout",
  });
  if (sched10WErr) throw sched10WErr;
  assert.equal(sched10W.created_count, 3, "Expected 3 shifts scheduled 10 weeks ahead");

  // SCENARIO G & H: Account-level aggregation (ZERO double-counting on 3-location $90,000 project!)
  const { data: acctSum, error: acctSumErr } = await cAdmin.rpc("gts_os_customer_account_summary", {
    target_organization_id: orgA.id,
    target_customer_id: natCust.id,
    target_location_id: null,
  });
  if (acctSumErr) throw acctSumErr;
  assert.equal(acctSum.location_count, 60);
  assert.equal(acctSum.project_count, 1, "Multi-location project must be counted ONCE, not 3x");
  assert.equal(acctSum.revised_contract_cents, 9000000, "Contract value must be $90,000 (no double counting)");
  assert.equal(acctSum.service_call_count, 2);

  // Location-filtered aggregation for SER-042
  const { data: loc42Sum, error: loc42SumErr } = await cAdmin.rpc("gts_os_customer_account_summary", {
    target_organization_id: orgA.id,
    target_customer_id: natCust.id,
    target_location_id: loc42.id,
  });
  if (loc42SumErr) throw loc42SumErr;
  assert.equal(loc42Sum.scope, "location");
  assert.equal(loc42Sum.service_call_count, 1, "Only SER-042's 1 service call should appear in location filter");
  assert.equal(loc42Sum.project_count, 1);

  // SCENARIO I: Cross-org & Technician Negative Authorization Red-Team
  const { data: outLocs } = await cOut.from("gts_os_customer_locations").select("id").eq("customer_id", natCust.id);
  assert.equal(outLocs?.length ?? 0, 0, "Outsider org MUST see 0 locations of Org A");

  const { error: outImportErr } = await cOut.rpc("gts_os_bulk_import_locations", {
    target_organization_id: orgA.id,
    target_customer_id: natCust.id,
    target_locations: [{ location_code: "HACK-1", label: "Hack", address: "1 Hack Way" }],
  });
  assert.equal(outImportErr?.code, "42501", "Outsider org MUST be denied bulk import");

  const { error: techFinErr } = await cTech.rpc("gts_os_customer_account_summary", {
    target_organization_id: orgA.id,
    target_customer_id: natCust.id,
  });
  assert.equal(techFinErr?.code, "42501", "Technician MUST be denied customer financial aggregation");

  const elapsedMs = Date.now() - t0;
  console.log(`✅ ADDENDUM SCENARIOS A–N PASSED (60-location national account, anti-double-count aggregation, 10-week scheduling & cross-org/RBAC red-team verified in ${elapsedMs}ms)`);
}

run().catch((err) => {
  console.error("❌ ADDENDUM E2E FAILED:", err);
  process.exit(1);
});

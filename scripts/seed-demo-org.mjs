/**
 * GTS OS — Isolated Synthetic Demonstration Organization Seeder
 * Protected by fail-closed `assertDisposableTestEnvironment`.
 * Creates a clearly labeled `[DEMO]` organization with 60-location national account,
 * single-site customer, 10-week schedule, proposal PDF, active project, service call,
 * timekeeping, daily report, billing readiness, and 6 role-specific demo logins.
 * Credentials are generated at runtime and NEVER committed to the repository.
 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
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
  scriptName: "seed-demo-org.mjs",
});

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function runLocalDbSql(sql) {
  execFileSync(
    "docker",
    ["exec", "-i", "supabase_db_gts-field", "psql", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"],
    { input: sql, stdio: ["pipe", "pipe", "inherit"] },
  );
}

function buildMultiPageDemoProposalPdf(proposalRef) {
  const esc = (s) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const makeStream = (lines) => {
    const ops = ["BT", "/F1 14 Tf", "50 750 Td", `(${esc(lines[0])}) Tj`, "/F1 10 Tf", "0 -22 Td"];
    for (let i = 1; i < lines.length; i += 1) {
      ops.push(`(${esc(lines[i])}) Tj`, "0 -16 Td");
    }
    ops.push("ET");
    return ops.join("\n");
  };

  const page1Stream = makeStream([
    "SYNTHETIC DEMONSTRATION PROPOSAL — NOT A LIVE CONTRACT",
    `Proposal Reference: ${proposalRef}`,
    "Prepared By: Georgia Technology Systems (GTS OS Sandbox)",
    "Customer: [DEMO] Peachtree Health Network (60-Location National Account)",
    "Service Locations: Clinic #001 (Atlanta), Clinic #015 (Augusta), Clinic #042 (Macon)",
    "--------------------------------------------------------------------------------",
    "PROJECT SCOPE & SERVICE DELIVERABLES",
    "1. Structured Cabling: 72 Cat6A shielded horizontal drops with Fluke certification.",
    "2. Access Control: Dual-credential proximity readers and door controllers at 3 clinics.",
    "3. Commissioning & Handoff: As-built labeling, test reports, and site walkthrough.",
    "4. Multi-Site Coordination: Phased 10-week crew schedule with zero clinic downtime.",
    "--------------------------------------------------------------------------------",
    "Page 1 of 2 | SYNTHETIC DEMONSTRATION MATERIAL ONLY",
  ]);

  const page2Stream = makeStream([
    "SYNTHETIC DEMONSTRATION PROPOSAL — COMMERCIAL TERMS",
    `Proposal Reference: ${proposalRef}`,
    "--------------------------------------------------------------------------------",
    "CONTRACT SUMMARY",
    "Pricing Mode: Lump Sum (Multi-Site Technology Services)",
    "Subtotal: $95,000.00 | Tax Treatment: Tax Exempt ($0.00)",
    "Total Contract Value: $95,000.00",
    "--------------------------------------------------------------------------------",
    "CONTRACTUAL BILLING SCHEDULE",
    "- Milestone 1 (50% Mobilization Deposit): $47,500.00 — Due upon acceptance",
    "- Milestone 2 (50% Final Completion):     $47,500.00 — Requires PM ops approval",
    "Payment Terms: Net 30 | Billing Entity: Peachtree Health Corporate AP",
    "--------------------------------------------------------------------------------",
    "ACCEPTANCE: [DEMO] Marcus Vance (VP Operations) | Signed PDF Reference",
    "Page 2 of 2 | SYNTHETIC DEMONSTRATION MATERIAL ONLY",
  ]);

  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>\nendobj\n",
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    `6 0 obj\n<< /Length ${Buffer.byteLength(page1Stream, "latin1")} >>\nstream\n${page1Stream}\nendstream\nendobj\n`,
    `7 0 obj\n<< /Length ${Buffer.byteLength(page2Stream, "latin1")} >>\nstream\n${page2Stream}\nendstream\nendobj\n`,
  ];

  let body = "%PDF-1.4\n";
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, "latin1"));
    body += obj;
  }
  const xrefStart = Buffer.byteLength(body, "latin1");
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    body += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  const buf = Buffer.from(body, "latin1");
  assert.ok(buf.subarray(0, 8).toString("latin1").startsWith("%PDF-1.4"), "Valid PDF header");
  assert.ok(body.includes("/Count 2"), "Must be a valid 2-page PDF");
  assert.ok(body.trimEnd().endsWith("%%EOF"), "Valid PDF EOF");
  return buf;
}

async function main() {
  const tag = randomUUID().slice(0, 6);
  const orgId = randomUUID();

  const personas = [
    { role: "Executive Owner", email: `demo-exec-${tag}@gts-demo.local`, fieldRole: "admin", osRole: "executive", password: `GtsExec!${randomUUID().slice(0, 8)}9` },
    { role: "Account Manager", email: `demo-am-${tag}@gts-demo.local`, fieldRole: "project_manager", osRole: "account_manager", password: `GtsAm!${randomUUID().slice(0, 8)}9` },
    { role: "Project Manager", email: `demo-pm-${tag}@gts-demo.local`, fieldRole: "project_manager", osRole: null, password: `GtsPm!${randomUUID().slice(0, 8)}9` },
    { role: "Service Manager", email: `demo-svc-${tag}@gts-demo.local`, fieldRole: "project_manager", osRole: "service_manager", password: `GtsSvc!${randomUUID().slice(0, 8)}9` },
    { role: "Accounting Lead", email: `demo-acct-${tag}@gts-demo.local`, fieldRole: "project_manager", osRole: "billing_manager", password: `GtsAcct!${randomUUID().slice(0, 8)}9` },
    { role: "Field Technician", email: `demo-tech-${tag}@gts-demo.local`, fieldRole: "technician", osRole: null, password: `GtsTech!${randomUUID().slice(0, 8)}9` },
  ];

  for (const p of personas) {
    const { data, error } = await admin.auth.admin.createUser({
      email: p.email,
      password: p.password,
      email_confirm: true,
    });
    assert.ifError(error);
    p.id = data.user.id;
  }

  const extraCrew = Array.from({ length: 12 }, (_, i) => {
    const n = String(i + 1).padStart(2, "0");
    return `('${orgId}', null, '[DEMO] Crew Tech ${n}', 'Field Technician', 'crew${n}-${tag}@gts-demo.local', 4500, 12500, true)`;
  }).join(",\n");

  runLocalDbSql(`
    insert into public.gts_field_organizations (id, slug, name)
    values ('${orgId}', 'demo-gts-${tag}', '[DEMO] Georgia Technology Systems Sandbox');
    insert into public.gts_field_members (organization_id, user_id, role, display_name, active) values
      ${personas.map((p) => `('${orgId}', '${p.id}', '${p.fieldRole}', '[DEMO] ${p.role}', true)`).join(",\n")};
    insert into public.gts_os_role_grants (organization_id, user_id, os_role, active) values
      ${personas.filter((p) => p.osRole).map((p) => `('${orgId}', '${p.id}', '${p.osRole}', true)`).join(",\n")};
    insert into public.gts_os_employees (organization_id, user_id, display_name, title, email, loaded_hourly_cost_cents, billable_rate_cents, active) values
      ${personas.map((p) => `('${orgId}', '${p.id}', '[DEMO] ${p.role}', '${p.role}', '${p.email}', 6000, 14500, true)`).join(",\n")},
      ${extraCrew};
  `);

  const signIn = async (persona) => {
    const c = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
    const { error } = await c.auth.signInWithPassword({ email: persona.email, password: persona.password });
    assert.ifError(error);
    return c;
  };

  const cExec = await signIn(personas[0]);
  const cPm = await signIn(personas[2]);
  const cSvc = await signIn(personas[3]);
  const cAcct = await signIn(personas[4]);
  const cTech = await signIn(personas[5]);

  // 1. National Customer (60 locations) + Single-Location Customer
  const { data: natCust, error: ncErr } = await cExec
    .from("gts_os_customers")
    .insert({
      organization_id: orgId,
      name: "[DEMO] Peachtree Health Network (60 Sites)",
      contact_name: "Marcus Vance",
      contact_email: "ap@peachtree-demo.local",
      billing_address: "200 Peachtree Plaza, Atlanta GA",
      payment_terms: "Net 30",
      tax_exempt: true,
    })
    .select("id")
    .single();
  assert.ifError(ncErr);

  const { error: scErr } = await cExec.from("gts_os_customers").insert({
    organization_id: orgId,
    name: "[DEMO] Midtown Dental Group",
    contact_name: "Dr. Priya Patel",
    contact_email: "office@midtown-demo.local",
    billing_address: "101 10th St NE, Atlanta GA",
    payment_terms: "Net 15",
  });
  assert.ifError(scErr);

  const locs = Array.from({ length: 60 }, (_, i) => ({
    location_code: `PHN-${String(i + 1).padStart(3, "0")}`,
    label: `[DEMO] Clinic #${String(i + 1).padStart(3, "0")}`,
    address: `${500 + i} Medical Pkwy`,
    city: i % 3 === 0 ? "Atlanta" : i % 3 === 1 ? "Augusta" : "Macon",
    state: "GA",
    postal_code: `303${String((i % 80) + 10)}`,
  }));
  const { error: impErr } = await cExec.rpc("gts_os_bulk_import_locations", {
    target_organization_id: orgId,
    target_customer_id: natCust.id,
    target_locations: locs,
  });
  assert.ifError(impErr);

  const { data: savedLocs, error: slErr } = await cExec
    .from("gts_os_customer_locations")
    .select("id")
    .eq("customer_id", natCust.id)
    .order("location_code", { ascending: true });
  assert.ifError(slErr);

  // 2. Proposal with Private PDF + Active Project + 10-Week Schedule
  const { data: prop, error: pErr } = await cExec
    .from("gts_os_estimates")
    .insert({
      organization_id: orgId,
      customer_id: natCust.id,
      primary_location_id: savedLocs[0].id,
      location_ids: [savedLocs[0].id, savedLocs[14].id, savedLocs[41].id],
      estimate_number: `DEMO-PROP-${tag}`,
      title: "[DEMO] 3-Clinic Cabling & Access Rollout",
      site_name: "Clinics 001, 015, 042",
      site_location: "Atlanta / Augusta / Macon GA",
      scope: "Cat6A structured cabling and access control modernization across 3 clinics.",
      status: "accepted",
      entry_mode: "pdf_upload",
      service_categories: ["structured_cabling", "access_control"],
      revenue_classification: "services",
      pricing_mode: "lump_sum",
      subtotal_cents: 9500000,
      tax_rate_bps: 0,
      tax_cents: 0,
      total_cents: 9500000,
      tax_treatment: "tax_exempt",
      billing_terms: "50% Deposit / 50% Completion",
      milestones: [
        { id: "deposit", label: "50% Mobilization Deposit", amount_cents: 4750000, requires_ops_approval: false },
        { id: "final", label: "50% Final Sign-Off", amount_cents: 4750000, requires_ops_approval: true },
      ],
      approved_by_customer: "Marcus Vance",
      acceptance_source: "signed_pdf",
    })
    .select("id")
    .single();
  assert.ifError(pErr);

  const pdfBytes = buildMultiPageDemoProposalPdf(`DEMO-PROP-${tag}`);
  const pdfPath = `${orgId}/${prop.id}/v1-demo-proposal.pdf`;
  const { error: upErr } = await cExec.storage.from("gts-proposals").upload(pdfPath, pdfBytes, {
    contentType: "application/pdf",
    upsert: false,
  });
  assert.ifError(upErr);
  const { error: regErr } = await cExec.rpc("gts_os_register_proposal_document", {
    target_organization_id: orgId,
    target_estimate_id: prop.id,
    target_file_name: "demo-proposal.pdf",
    target_byte_size: pdfBytes.length,
    target_sha256_hex: createHash("sha256").update(pdfBytes).digest("hex"),
    target_object_path: pdfPath,
  });
  assert.ifError(regErr);

  const { data: conv, error: convErr } = await cExec.rpc("gts_os_convert_estimate_to_project", {
    target_organization_id: orgId,
    target_estimate_id: prop.id,
    assigned_to: personas[5].id,
    scheduled_for: new Date().toISOString().slice(0, 10),
    work_order_code: `DEMO-WO-${tag}`,
  });
  assert.ifError(convErr);
  const projectId = conv.project_id;
  assert.ifError((await cPm.rpc("gts_os_ensure_project_milestones", { target_organization_id: orgId, target_project_id: projectId })).error);

  for (let w = 0; w < 10; w += 1) {
    const startD = new Date(Date.now() + (w * 7 + 1) * 86_400_000).toISOString().slice(0, 10);
    const endD = new Date(Date.now() + (w * 7 + 2) * 86_400_000).toISOString().slice(0, 10);
    const { error: shErr } = await cPm.rpc("gts_os_schedule_assignment_v2", {
      target_organization_id: orgId,
      target_user_ids: [personas[5].id],
      target_start_date: startD,
      target_end_date: endD,
      target_start_time: "07:30",
      target_end_time: "16:00",
      target_assignment_type: "project",
      target_confirmation_status: w < 6 ? "confirmed" : "tentative",
      target_project_id: projectId,
      target_location_id: savedLocs[41].id,
      target_label: `[DEMO] Clinic 042 Week ${w + 1}`,
    });
    assert.ifError(shErr);
  }

  // 3. Independent Service Call + Time Off + Timekeeping + Daily Report + Deposit Invoice
  assert.ifError(
    (
      await cSvc.rpc("gts_os_create_service_call", {
        target_organization_id: orgId,
        target_customer_id: natCust.id,
        target_title: "[DEMO] Badge reader offline at Clinic 015",
        target_description: "Practice service ticket for walkthrough.",
        target_severity: "priority",
        target_site_address: "514 Medical Pkwy, Augusta GA",
        target_location_id: savedLocs[14].id,
        target_assigned_to: personas[5].id,
        target_scheduled_for: new Date().toISOString().slice(0, 10),
      })
    ).error,
  );

  const ptoDate = new Date(Date.now() + 85 * 86_400_000).toISOString().slice(0, 10);
  assert.ifError(
    (
      await cTech.rpc("gts_os_submit_time_off", {
        target_organization_id: orgId,
        target_start_date: ptoDate,
        target_end_date: ptoDate,
        target_reason: "[DEMO] Practice PTO request",
      })
    ).error,
  );

  const { data: clk, error: clkErr } = await cTech.rpc("gts_os_clock_in", {
    target_organization_id: orgId,
    target_entry_type: "project",
    target_project_id: projectId,
    target_job_reference: `DEMO-WO-${tag}`,
    target_location_consent: false,
  });
  assert.ifError(clkErr);
  assert.ifError(
    (
      await cTech.rpc("gts_os_clock_out", {
        target_organization_id: orgId,
        target_time_entry_id: clk.time_entry_id,
        target_break_minutes: 0,
        target_location_consent: false,
      })
    ).error,
  );

  assert.ifError(
    (
      await cTech.from("gts_os_daily_reports").insert({
        organization_id: orgId,
        technician_name: "[DEMO] Field Technician",
        project_id: projectId,
        job_reference: `DEMO-WO-${tag}`,
        work_summary: "[DEMO] Completed 18 Cat6A drops and labeled patch panel A.",
        hours_worked: 8,
        signature_name: "[DEMO] Field Technician",
      })
    ).error,
  );

  const { data: inv, error: invErr } = await cAcct.rpc("gts_os_release_milestone_invoice", {
    target_organization_id: orgId,
    target_project_id: projectId,
    target_milestone_id: "deposit",
    target_invoice_number: `DEMO-INV-${tag}`,
    target_subtotal_cents: 4750000,
    target_due_on: new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10),
    target_idempotency_key: `demo-dep-${tag}`,
  });
  assert.ifError(invErr);
  assert.ifError(
    (
      await cAcct.rpc("gts_os_record_payment", {
        target_organization_id: orgId,
        target_invoice_id: inv.invoice_id,
        target_amount_cents: 4750000,
        target_method: "ach",
        target_reference: "DEMO-ACH-47500",
      })
    ).error,
  );

  console.log(`\n✅ ISOLATED [DEMO] ORGANIZATION SEEDED (${orgId})`);
  console.log(`Proposal PDF verified: 2-page valid PDF (${pdfBytes.length} bytes) uploaded to private gts-proposals bucket.`);
  if (process.env.CI) {
    console.log("Demo credentials suppressed in CI logs.");
  } else {
    console.log("Role-specific temporary demo accounts (unique per-role passwords, never committed to repo):");
    for (const p of personas) {
      console.log(`  - ${p.role.padEnd(18)} | ${p.email} | (password generated: ${p.password.slice(0, 4)}***)`);
    }
  }
}

main().catch((err) => {
  console.error("❌ DEMO SEED FAILED:", err);
  process.exit(1);
});

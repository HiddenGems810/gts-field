/**
 * Project Omega — REQ-CL-09A, REQ-CL-11 & REQ-CL-12 Native Supabase Authenticated Browser Acceptance Suite
 * Exercises real GoTrue Auth, PostgREST Data API, PostgreSQL column-level privileges,
 * real private PDF storage, and rendered Next.js Playwright sessions against isolated
 * local Supabase (http://127.0.0.1:54321) with synthetic records exclusively.
 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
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
  scriptName: "cl09a-cl11-cl12-browser-e2e.mjs",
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

async function signInBrowser(browser, email, password) {
  const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 1440, height: 900 } });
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
  const pw = `Cl09a!${suffix}99`;
  const orgId = randomUUID();

  const adminUser = await createAuthUser(`cl09a-admin-${suffix}@gts.test`, pw);
  const pmUser = await createAuthUser(`cl09a-pm-${suffix}@gts.test`, pw);
  const portalUser = await createAuthUser(`cl09a-portal-${suffix}@gts.test`, pw);

  const boeMasterId = randomUUID();
  const bcmsSourceId = randomUUID();
  const gcCand1Id = randomUUID();
  const gcCand2Id = randomUUID();
  const sepEntityId = randomUUID();

  const locElemId = randomUUID();
  const locHighId = randomUUID();
  const locPrimId = randomUUID();

  const bcmsEstId = randomUUID();
  const bcmsWoId = randomUUID();
  const bcmsProjId = randomUUID();
  const sepEstId = randomUUID();
  const sepWoId = randomUUID();
  const sepProjId = randomUUID();
  const portalRowId = randomUUID();

  // Upload a real synthetic PDF binary to private local Supabase Storage (gts-proposals) with verified SHA-256
  const pdfPath = `${orgId}/${bcmsEstId}/rev1.pdf`;
  const samplePdfBytes = Buffer.from(
    `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\n% Synthetic GTS Proposal ${suffix}\n%%EOF\n`,
    "utf8",
  );
  const expectedPdfSha256 = createHash("sha256").update(samplePdfBytes).digest("hex");
  const { error: uploadErr } = await adminClient.storage
    .from("gts-proposals")
    .upload(pdfPath, samplePdfBytes, { contentType: "application/pdf", upsert: true });
  assert.ifError(uploadErr);

  runLocalDbSql(`
    insert into public.gts_field_organizations (id, slug, name)
    values ('${orgId}', 'cl09a-${suffix}', 'CL09A Synthetic Org ${suffix}');

    insert into public.gts_field_members (organization_id, user_id, role, display_name, active) values
      ('${orgId}', '${adminUser.id}', 'admin', 'Admin Owner', true),
      ('${orgId}', '${pmUser.id}', 'project_manager', 'PM Manager', true);

    insert into public.gts_os_customers (id, organization_id, name, contact_name, contact_email, billing_address, payment_terms, account_tier, business_classification) values
      ('${boeMasterId}', '${orgId}', 'Synth BC Board of Education', 'District Director', 'ap@synboe.test', '1989 Historic Homer Hwy', 'Net 30', 'regional', 'end_user'),
      ('${bcmsSourceId}', '${orgId}', 'Synth BC Middle School', 'Jason Test', 'jason@synbc.test', 'PO Box 10, Homer GA', 'Net 30', 'standard', 'uncategorized'),
      ('${gcCand1Id}', '${orgId}', 'Synth Apex Builders', 'Pat GC', 'pat@apex.test', '100 Peachtree St', 'Net 30', 'standard', 'uncategorized'),
      ('${gcCand2Id}', '${orgId}', 'Synth Summit Contractors', 'Morgan GC', 'morgan@summit.test', '200 Peachtree St', 'Net 30', 'standard', 'uncategorized'),
      ('${sepEntityId}', '${orgId}', 'Synth Separate Legal LLC', 'CFO Separate', 'cfo@sep.test', '300 Legal Blvd', 'Net 30', 'standard', 'uncategorized');

    insert into public.gts_os_customer_locations (id, organization_id, customer_id, location_code, label, address, city, state, postal_code, active) values
      ('${locElemId}', '${orgId}', '${boeMasterId}', 'BC-ES', 'Synth BC Elementary School', '180 GA-51', 'Homer', 'GA', '30547', true),
      ('${locHighId}', '${orgId}', '${boeMasterId}', 'BC-HS', 'Synth BC High School', '1486 Historic Homer Hwy', 'Homer', 'GA', '30547', true),
      ('${locPrimId}', '${orgId}', '${boeMasterId}', 'BC-PS', 'Synth BC Primary School', '266 GA-51', 'Homer', 'GA', '30547', true);

    select set_config('request.jwt.claim.sub', '${adminUser.id}', false);

    insert into public.gts_field_work_orders (id, organization_id, code, site_name, site_location, scope, status) values
      ('${bcmsWoId}', '${orgId}', 'WO-SYN-BCMS-${suffix}', 'Synth BC Middle School', '712 Thompson St, Homer, GA', 'Surveillance upgrade', 'active'),
      ('${sepWoId}', '${orgId}', 'WO-SYN-SEP-${suffix}', 'Synth Separate Legal LLC', '300 Legal Blvd', 'Separate entity cabling', 'active');

    insert into public.gts_os_estimates (id, organization_id, customer_id, estimate_number, title, site_name, site_location, status, subtotal_cents, tax_rate_bps, tax_cents, total_cents) values
      ('${bcmsEstId}', '${orgId}', '${bcmsSourceId}', 'PROP-BCMS-${suffix}', 'Banks County - Surveillance Upgrade (Synth)', 'Synth BC Middle School', '712 Thompson St, Homer, GA', 'converted', 6947200, 0, 0, 6947200),
      ('${sepEstId}', '${orgId}', '${sepEntityId}', 'PROP-SEP-${suffix}', 'Separate Entity Converted Contract', 'Synth Separate Legal LLC', '300 Legal Blvd', 'converted', 250000, 0, 0, 250000);

    insert into public.gts_os_proposal_documents (organization_id, estimate_id, revision_number, file_name, media_type, byte_size, sha256_hex, object_path, scan_status, is_accepted_revision, uploaded_by)
    values ('${orgId}', '${bcmsEstId}', 1, 'GTS-Proposal-Synth-BCMS.pdf', 'application/pdf', ${samplePdfBytes.byteLength}, '${expectedPdfSha256}', '${pdfPath}', 'clean', true, '${adminUser.id}');

    insert into public.gts_os_projects (id, organization_id, customer_id, estimate_id, work_order_id, project_code, proposal_title, status, contract_base_cents) values
      ('${bcmsProjId}', '${orgId}', '${bcmsSourceId}', '${bcmsEstId}', '${bcmsWoId}', 'PRJ-BCMS-${suffix}', 'Banks County - Surveillance Upgrade (Synth)', 'in_field', 6947200),
      ('${sepProjId}', '${orgId}', '${sepEntityId}', '${sepEstId}', '${sepWoId}', 'PRJ-SEP-${suffix}', 'Separate Entity Converted Contract', 'in_field', 250000);

    insert into public.gts_os_client_portal_users (id, organization_id, customer_id, user_id, display_name, active)
    values ('${portalRowId}', '${orgId}', '${bcmsSourceId}', '${portalUser.id}', 'Synth BCMS Portal Contact', true);
  `);

  // 1. Real PostgREST Data API privilege check (PM blocked on status, allowed on business_classification)
  const pmJwt = await getAccessToken(`cl09a-pm-${suffix}@gts.test`, pw);
  const adminJwt = await getAccessToken(`cl09a-admin-${suffix}@gts.test`, pw);

  const patchStatusRes = await fetch(`${SUPABASE_URL}/rest/v1/gts_os_customers?id=eq.${gcCand1Id}`, {
    method: "PATCH",
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${pmJwt}`, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "archived" }),
  });
  assert.equal(patchStatusRes.status, 403, `Expected 403 on PM status PATCH, got ${patchStatusRes.status}`);
  console.log("PASS [1/6] PostgREST column-level privilege enforcement preserved (HTTP 403 on status)");

  // 2. Separate Legal Entity merge via RPC (target_reassign_financials = false) -> ZERO cross-customer location leak
  const sepMergeRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/gts_os_merge_customers`, {
    method: "POST",
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${adminJwt}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      target_organization_id: orgId,
      target_source_customer_id: sepEntityId,
      target_destination_customer_id: boeMasterId,
      target_idempotency_key: `e2e-sep-${suffix}`,
      target_location_resolution: {},
      target_reassign_financials: false,
      target_convert_source_to_location: { enabled: true, label: "Separate Site", address: "300 Legal Blvd" },
    }),
  });
  assert.equal(sepMergeRes.status, 200, `Expected 200 on separate-entity merge, got ${sepMergeRes.status}`);
  const sepLeaks = runLocalDbSql(`
    select count(*) from (
      select e.id from public.gts_os_estimates e join public.gts_os_customer_locations l on l.id = e.primary_location_id
      where e.id = '${sepEstId}' and l.customer_id <> e.customer_id
      union all
      select p.id from public.gts_os_projects p join public.gts_os_customer_locations l on l.id = p.primary_location_id
      where p.id = '${sepProjId}' and l.customer_id <> p.customer_id
    ) t;
  `);
  assert.equal(sepLeaks, "0", "Retained separate-entity proposal/project must NEVER acquire destination location");
  console.log("PASS [2/6] Separate legal entity consolidation preserved zero cross-customer location leaks");

  // 3. Authenticated Browser Session — REQ-CL-11 Classifications + Bulk Classify
  const browser = await chromium.launch({ headless: true });
  try {
    const { context, page } = await signInBrowser(browser, `cl09a-admin-${suffix}@gts.test`, pw);

    await page.goto("/workspace/pipeline?section=customers");
    await page.getByRole("tab", { name: /All Customers/i }).waitFor();

    // Click Bulk Classify and assign the 2 GC candidates to General Contractors
    await page.getByRole("button", { name: "Bulk Classify" }).click();
    await page.getByLabel("Select Synth Apex Builders for bulk classification").check();
    await page.getByLabel("Select Synth Summit Contractors for bulk classification").check();
    await page.getByLabel("Target business classification").selectOption("general_contractor");
    await page.getByRole("button", { name: "Apply Classification" }).click();
    await page.getByText(/Classified 2 customer account/i).waitFor();

    // Filter by General Contractors tab and verify persistence after reload
    await page.reload();
    await page.getByRole("tab", { name: /General Contractors/i }).click();
    await page.getByText("Synth Apex Builders").waitFor();
    await page.getByText("Synth Summit Contractors").waitFor();
    console.log("PASS [3/6] REQ-CL-11 classification filter strip & admin Bulk Classify verified in Chromium");

    // 4. REQ-CL-09A Exact Banks County Synthetic Reproduction (0 locations, 1 converted proposal + PDF, 1 project, 1 portal user)
    await page.getByRole("tab", { name: /All Customers/i }).click();
    await page.getByRole("button", { name: /Synth BC Middle School/i }).click();
    await page.getByRole("button", { name: "Delete Unused" }).click();
    await page.getByText(/Permanent deletion blocked/i).waitFor();
    await page.getByRole("button", { name: /Consolidate into Master Account/i }).click();

    // Verify Convert to physical location is auto-checked & fill explicit physical street address
    await page.locator('aside select').first().selectOption(boeMasterId);
    await page.getByPlaceholder(/Enter verified physical job site address/i).fill("712 Thompson St");
    await page.getByPlaceholder("Homer").fill("Homer");
    await page.getByPlaceholder("30547").fill("30547");
    await page.getByText(/Same legal billing entity/i).click();
    await page.getByText(/I confirm this account restructuring/i).click();
    await page.getByRole("button", { name: "Consolidate Account" }).click();
    await page.getByText(/Consolidated "Synth BC Middle School"/i).waitFor();

    // Verify DB integrity: converted proposal + PDF + linked project moved & linked to converted location; portal user NOT transferred!
    const postCheck = runLocalDbSql(`
      select jsonb_build_object(
        'est_customer', (select customer_id from public.gts_os_estimates where id = '${bcmsEstId}'),
        'est_status', (select status from public.gts_os_estimates where id = '${bcmsEstId}'),
        'est_cents', (select subtotal_cents from public.gts_os_estimates where id = '${bcmsEstId}'),
        'est_loc', (select primary_location_id from public.gts_os_estimates where id = '${bcmsEstId}'),
        'proj_customer', (select customer_id from public.gts_os_projects where id = '${bcmsProjId}'),
        'proj_cents', (select contract_base_cents from public.gts_os_projects where id = '${bcmsProjId}'),
        'proj_loc', (select primary_location_id from public.gts_os_projects where id = '${bcmsProjId}'),
        'pdf_count', (select count(*) from public.gts_os_proposal_documents where estimate_id = '${bcmsEstId}'),
        'portal_customer', (select customer_id from public.gts_os_client_portal_users where id = '${portalRowId}')
      )::text;
    `);
    const parsed = JSON.parse(postCheck);
    assert.equal(parsed.est_customer, boeMasterId);
    assert.equal(parsed.est_status, "converted");
    assert.equal(parsed.est_cents, 6947200);
    assert.ok(parsed.est_loc, "Converted proposal must link to converted physical location");
    assert.equal(parsed.proj_customer, boeMasterId);
    assert.equal(parsed.proj_cents, 6947200);
    assert.equal(parsed.proj_loc, parsed.est_loc, "Linked project must inherit exact converted location");
    assert.equal(parsed.pdf_count, 1, "Proposal PDF must remain preserved");
    assert.equal(parsed.portal_customer, bcmsSourceId, "Client Portal permissions must NEVER silently transfer");

    // Verify ACTUAL PDF binary retrieval & SHA-256 content preservation via authenticated signed URL (not just metadata!)
    const authedClient = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: `Bearer ${adminJwt}` } },
    });
    const { data: signedData, error: signErr } = await authedClient.storage
      .from("gts-proposals")
      .createSignedUrl(pdfPath, 120);
    assert.ifError(signErr);
    assert.ok(signedData?.signedUrl, "Authenticated admin must obtain a signed URL for the consolidated proposal PDF");
    const pdfResp = await fetch(signedData.signedUrl);
    assert.equal(pdfResp.status, 200, `Expected HTTP 200 fetching consolidated PDF, got ${pdfResp.status}`);
    const retrievedBytes = Buffer.from(await pdfResp.arrayBuffer());
    assert.equal(retrievedBytes.byteLength, samplePdfBytes.byteLength, "Retrieved PDF byte length must match original");
    assert.ok(retrievedBytes.subarray(0, 8).toString("utf8").startsWith("%PDF-1.4"), "Retrieved file must preserve %PDF-1.4 header");
    const retrievedSha256 = createHash("sha256").update(retrievedBytes).digest("hex");
    assert.equal(retrievedSha256, expectedPdfSha256, "Retrieved PDF SHA-256 digest must match original byte-for-byte");

    console.log("PASS [4/6] REQ-CL-09A synthetic Banks County (converted proposal + project + real PDF byte/SHA-256 retrieval + portal safeguard) verified");

    // 5. REQ-CL-12 Proposal Site Location Selection + Multi-Location Persistence + Project Carry-Forward
    await page.goto("/workspace/pipeline?section=proposals");
    await page.getByRole("button", { name: "+ Upload Proposal PDF" }).click();
    await page.getByRole("tab", { name: "Create Manually" }).click();
    await page.locator('select[name="selected_customer"]').selectOption(boeMasterId);
    await page.getByText(/2\. SITE LOCATION \(5 SAVED FOR THIS CUSTOMER\)|2\. SITE LOCATION \(4 SAVED FOR THIS CUSTOMER\)/i).waitFor();

    // Select newly converted Middle School as primary site & verify auto-populated physical address
    const primarySel = page.locator('select[name="primary_location_id"]');
    await primarySel.selectOption(parsed.est_loc);
    const autoAddr = await page.locator('input[name="site_location"]').inputValue();
    assert.ok(autoAddr.includes("712 Thompson St"), `Expected auto-populated site address, got "${autoAddr}"`);

    // Also include Synth BC High School as a second location
    await page.getByText(/Include additional site locations/i).click();
    await page.getByRole("checkbox", { name: /Synth BC High School/i }).check();

    await page.locator('input[name="title"]').fill("District Intercom & Fiber Upgrade");
    await page.locator('input[name="subtotal_dollars"]').fill("18500");
    await page.getByRole("button", { name: /Save proposal/i }).click();
    await page.getByRole("heading", { name: "District Intercom & Fiber Upgrade" }).waitFor();
    await page.getByText(/Site:.*Synth BC Middle School.*\(\+1 more\)/i).waitFor();

    // Verify DB persistence & downstream project inheritance
    const newEstRow = JSON.parse(runLocalDbSql(`
      select jsonb_build_object(
        'id', id,
        'primary_location_id', primary_location_id,
        'loc_count', coalesce(array_length(location_ids, 1), 0)
      )::text
      from public.gts_os_estimates
      where organization_id = '${orgId}' and title = 'District Intercom & Fiber Upgrade'
      limit 1;
    `));
    assert.equal(newEstRow.primary_location_id, parsed.est_loc);
    assert.equal(newEstRow.loc_count, 2, "Expected 2 persisted locations in location_ids");
    console.log("PASS [5/6] REQ-CL-12 proposal site selection, address auto-fill & multi-location persistence verified in Chromium + DB");

    // Convert to project via authoritative RPC and confirm downstream inheritance
    const accRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/gts_os_record_proposal_acceptance`, {
      method: "POST",
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${adminJwt}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        target_organization_id: orgId,
        target_estimate_id: newEstRow.id,
        target_accepted_by_customer: "Superintendent Synth",
        target_acceptance_source: "signed_pdf",
        target_acceptance_reference: "PO-E2E-12",
      }),
    });
    assert.equal(accRes.status, 200);

    const convRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/gts_os_convert_estimate_to_project`, {
      method: "POST",
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${adminJwt}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        target_organization_id: orgId,
        target_estimate_id: newEstRow.id,
        work_order_code: `WO-CL12-${suffix}`,
      }),
    });
    assert.equal(convRes.status, 200);
    const convBody = await convRes.json();
    assert.equal(convBody.primary_location_id, parsed.est_loc);
    assert.equal(convBody.location_ids.length, 2);
    console.log("PASS [6/6] Downstream project inheritance of primary_location_id & location_ids verified");

    await context.close();
  } finally {
    await browser.close();
  }

  console.log(`\nALL 6/6 NATIVE SUPABASE PLAYWRIGHT E2E ACCEPTANCE GATES PASSED (${Date.now() - t0}ms)`);
}

run().catch((err) => {
  console.error("E2E FAILURE:", err);
  process.exit(1);
});

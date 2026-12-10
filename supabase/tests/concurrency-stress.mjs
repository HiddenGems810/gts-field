import assert from "node:assert/strict";
import { spawn } from "node:child_process";

const psqlBin = process.env.GTS_PSQL_BIN ?? "C:\\Program Files\\PostgreSQL\\17\\bin\\psql.exe";
const pgHost = process.env.GTS_PG_HOST ?? "127.0.0.1";
const pgPort = process.env.GTS_PG_PORT ?? "55432";
const pgDb = process.env.GTS_PG_DB ?? "gts_sovereign";
const pgUser = process.env.GTS_PG_USER ?? "postgres";

function runPsql(sql) {
  return new Promise((resolve) => {
    const child = spawn(
      psqlBin,
      ["-h", pgHost, "-p", pgPort, "-U", pgUser, "-d", pgDb, "-v", "ON_ERROR_STOP=1", "-t", "-A", "-c", sql],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("close", (code) => resolve({ code: code ?? 1, stdout: stdout.trim(), stderr: stderr.trim() }));
  });
}

const ORG_ID = "33333333-3333-4333-8333-333333333333";
const ADMIN_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const TECH_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

async function main() {
  // 1. Seed isolated concurrency test tenant
  const seed = await runPsql(`
    insert into auth.users (id, email) values
      ('${ADMIN_ID}', 'conc-admin@example.test'),
      ('${TECH_ID}', 'conc-tech@example.test')
    on conflict (id) do nothing;

    insert into public.gts_field_organizations (id, slug, name)
    values ('${ORG_ID}', 'conc-test-org', 'Concurrency Test Org')
    on conflict (id) do nothing;

    insert into public.gts_field_members (organization_id, user_id, role, display_name) values
      ('${ORG_ID}', '${ADMIN_ID}', 'admin', 'Conc Admin'),
      ('${ORG_ID}', '${TECH_ID}', 'technician', 'Conc Tech')
    on conflict (organization_id, user_id) do nothing;

    with c as (
      insert into public.gts_os_customers (organization_id, name, contact_name, contact_email, billing_address, tax_exempt)
      values ('${ORG_ID}', 'Concurrency Corp', 'Alex Rivera', 'alex@conc.test', '500 Race Ave', false)
      returning id
    ), e as (
      insert into public.gts_os_estimates (
        organization_id, customer_id, estimate_number, title, site_name, site_location, scope,
        status, tax_rate_bps, milestones
      )
      select '${ORG_ID}', c.id, 'EST-CONC-1', 'Race Site', 'Race Site', '500 Race Ave', 'Parallel stress test scope',
        'accepted', 700,
        '[
          {"id":"deposit-50","label":"50% Deposit","amount_cents":50000,"requires_ops_approval":false},
          {"id":"progress-0","label":"Progress 0","amount_cents":40000,"requires_ops_approval":false},
          {"id":"progress-1","label":"Progress 1","amount_cents":40000,"requires_ops_approval":false},
          {"id":"progress-2","label":"Progress 2","amount_cents":40000,"requires_ops_approval":false},
          {"id":"progress-3","label":"Progress 3","amount_cents":40000,"requires_ops_approval":false},
          {"id":"progress-4","label":"Progress 4","amount_cents":40000,"requires_ops_approval":false}
        ]'::jsonb
      from c
      returning id
    )
    insert into public.gts_os_estimate_lines (organization_id, estimate_id, category, description, quantity, unit_price_cents, cost_unit_cents)
    select '${ORG_ID}', e.id, 'hardware', '4K Camera', 4, 25000, 10000 from e
    returning estimate_id;
  `);
  assert.equal(seed.code, 0, `Seed failed: ${seed.stderr}`);
  const estimateId = seed.stdout.split(/\r?\n/).find((line) => /^[0-9a-f-]{36}$/i.test(line.trim()))?.trim();
  assert.ok(estimateId, `Unexpected estimateId output: ${seed.stdout}`);

  // 2. CONCURRENCY TEST 1: 5 simultaneous estimate-to-project conversions on the SAME estimate
  const convSql = `
    begin;
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${ADMIN_ID}', true);
    select set_config('request.jwt.claim.role', 'authenticated', true);
    select public.gts_os_convert_estimate_to_project('${ORG_ID}', '${estimateId}', 'WO-CONC-1', '${TECH_ID}', current_date);
    commit;
  `;
  const convResults = await Promise.all(Array.from({ length: 5 }, () => runPsql(convSql)));
  for (const res of convResults) {
    assert.equal(res.code, 0, `Concurrent conversion errored: ${res.stderr}`);
  }
  const convJson = convResults.map((r) => JSON.parse(r.stdout.split(/\r?\n/).find((l) => l.startsWith("{"))));
  const createdCount = convJson.filter((j) => j.idempotent_replay === false).length;
  const replayCount = convJson.filter((j) => j.idempotent_replay === true).length;
  assert.equal(createdCount, 1, `Expected exactly 1 fresh project creation, got ${createdCount}`);
  assert.equal(replayCount, 4, `Expected 4 idempotent replays, got ${replayCount}`);
  const projectId = convJson[0].project_id;
  assert.ok(convJson.every((j) => j.project_id === projectId), "All 5 concurrent conversions must resolve to the same project_id");
  console.log("PASS [Concurrency 1]: 5 parallel estimate conversions -> 1 created, 4 idempotent replays, 0 errors.");

  // 3. CONCURRENCY TEST 2: 5 simultaneous invoice requests with IDENTICAL idempotency_key ($500 deposit)
  const sameKeySql = `
    begin;
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${ADMIN_ID}', true);
    select set_config('request.jwt.claim.role', 'authenticated', true);
    select public.gts_os_release_milestone_invoice('${ORG_ID}', '${projectId}', 'deposit-50', 'INV-CONC-DEP', 'idem-race-dep-1', 50000, current_date + 15);
    commit;
  `;
  const sameKeyResults = await Promise.all(Array.from({ length: 5 }, () => runPsql(sameKeySql)));
  for (const res of sameKeyResults) {
    assert.equal(res.code, 0, `Concurrent same-key invoice errored (race condition!): ${res.stderr}`);
  }
  const sameKeyJson = sameKeyResults.map((r) => JSON.parse(r.stdout.split(/\r?\n/).find((l) => l.startsWith("{"))));
  assert.equal(sameKeyJson.filter((j) => j.idempotent_replay === false).length, 1, "Expected exactly 1 fresh invoice");
  assert.equal(sameKeyJson.filter((j) => j.idempotent_replay === true).length, 4, "Expected 4 idempotent invoice replays");
  const depositInvoiceId = sameKeyJson[0].invoice_id;
  assert.ok(sameKeyJson.every((j) => j.invoice_id === depositInvoiceId), "All 5 parallel calls must return the same invoice_id");
  console.log("PASS [Concurrency 2]: 5 parallel same-idempotency-key invoices -> 1 issued, 4 clean replays, 0 duplicate errors.");

  // 4. CONCURRENCY TEST 3: 5 simultaneous invoice requests with DIFFERENT keys ($400 each; only $500 remains on $1,000 contract!)
  const diffKeyPromises = Array.from({ length: 5 }, (_, idx) =>
    runPsql(`
      begin;
      set local role authenticated;
      select set_config('request.jwt.claim.sub', '${ADMIN_ID}', true);
      select set_config('request.jwt.claim.role', 'authenticated', true);
      select public.gts_os_release_milestone_invoice('${ORG_ID}', '${projectId}', 'progress-${idx}', 'INV-CONC-P${idx}', 'idem-diff-${idx}', 40000, current_date + 20);
      commit;
    `),
  );
  const diffKeyResults = await Promise.all(diffKeyPromises);
  const succeeded = diffKeyResults.filter((r) => r.code === 0);
  const rejected = diffKeyResults.filter((r) => r.code !== 0);
  assert.equal(succeeded.length, 1, `Expected exactly 1 of 5 competing $400 invoices to succeed, got ${succeeded.length}`);
  assert.equal(rejected.length, 4, `Expected 4 competing $400 invoices to be rejected for over-billing, got ${rejected.length}`);
  for (const rej of rejected) {
    assert.match(rej.stderr, /exceeds authorized contract value/i, `Unexpected rejection reason: ${rej.stderr}`);
  }
  const totalCheck = await runPsql(`select sum(subtotal_cents) from public.gts_os_invoices where project_id = '${projectId}' and status <> 'void';`);
  assert.equal(Number(totalCheck.stdout), 90000, `Total invoiced subtotal must be 90000 cents, got ${totalCheck.stdout}`);
  console.log("PASS [Concurrency 3]: 5 parallel competing $400 invoices -> 1 succeeded, 4 blocked by contract cap (90,000 <= 100,000 cents).");

  // 5. CONCURRENCY TEST 4: Invalid monetary values (0, negative) & immutable issued invoice protection
  const zeroRes = await runPsql(`
    begin;
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${ADMIN_ID}', true);
    select public.gts_os_release_milestone_invoice('${ORG_ID}', '${projectId}', 'progress-zero', 'INV-ZERO', 'idem-zero', 0, current_date + 10);
    commit;
  `);
  assert.notEqual(zeroRes.code, 0, "Zero-cent invoice must be rejected");
  const negRes = await runPsql(`
    begin;
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${ADMIN_ID}', true);
    select public.gts_os_release_milestone_invoice('${ORG_ID}', '${projectId}', 'progress-neg', 'INV-NEG', 'idem-neg', -500, current_date + 10);
    commit;
  `);
  assert.notEqual(negRes.code, 0, "Negative-cent invoice must be rejected");
  const tamperRes = await runPsql(`
    begin;
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${ADMIN_ID}', true);
    update public.gts_os_invoices set idempotency_key = 'tampered-key' where id = '${depositInvoiceId}';
    commit;
  `);
  assert.notEqual(tamperRes.code, 0, "Mutating invoice idempotency_key must be blocked by guard_os_invoice()");
  console.log("PASS [Concurrency 4]: Zero/negative invoices and issued-invoice tampering all blocked.");
}

main().catch((err) => {
  console.error("CONCURRENCY STRESS FAILED:", err);
  process.exit(1);
});

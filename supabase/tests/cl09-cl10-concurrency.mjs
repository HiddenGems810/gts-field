#!/usr/bin/env node
/**
 * True Multi-Connection PG17 Concurrency Stress Suite for REQ-CL-09 & REQ-CL-10.
 * Spawns genuine simultaneous separate `psql` database sessions (NOT sequential calls):
 *   1. Two simultaneous sessions attempting `gts_os_merge_customers()` on the same source customer
 *      with distinct idempotency keys -> exactly 1 succeeds, 1 rejected cleanly.
 *   2. Two simultaneous authenticated crew sessions (Tech 1 & Tech 2) completing the exact same
 *      shared shift task -> both return cleanly; exactly 1 records completion and 1 receives
 *      `already_completed: true`, preserving the first technician's attribution & timestamp.
 */
import { spawn } from "node:child_process";
import assert from "node:assert/strict";

const psqlExe = process.env.GTS_PSQL_BIN || "psql";
const pgHost = process.env.GTS_PG_HOST || "127.0.0.1";
const pgPort = process.env.GTS_PG_PORT || "5432";
const pgDb = process.env.GTS_PG_DB || "gts_sovereign";
const pgUser = process.env.GTS_PG_USER || "postgres";

function runPsql(sql) {
  return new Promise((resolve) => {
    const child = spawn(
      psqlExe,
      ["-h", pgHost, "-p", pgPort, "-U", pgUser, "-d", pgDb, "-v", "ON_ERROR_STOP=1", "-t", "-A", "-c", sql],
      { env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD || "postgres" }, stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("close", (code) => resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() }));
  });
}

async function main() {
  // 1. Seed isolated org, admin, 2 techs, 2 customers, 1 shared crew shift with 1 task
  const seed = await runPsql(`
    do $$
    declare
      v_org uuid := '99999999-0000-4000-8000-000000000001';
      v_admin uuid := '99999999-0000-4000-8000-000000000011';
      v_t1 uuid := '99999999-0000-4000-8000-000000000012';
      v_t2 uuid := '99999999-0000-4000-8000-000000000013';
      v_dst uuid := '99999999-0000-4000-8000-000000000021';
      v_src uuid := '99999999-0000-4000-8000-000000000022';
      v_sched jsonb;
    begin
      delete from public.gts_field_organizations where id = v_org;
      delete from auth.users where id in (v_admin, v_t1, v_t2);

      insert into auth.users (id, email) values
        (v_admin, 'conc-admin@synth.local'),
        (v_t1, 'conc-t1@synth.local'),
        (v_t2, 'conc-t2@synth.local');

      insert into public.gts_field_organizations (id, name, slug) values (v_org, 'Concurrency Org', 'conc-org-cl09');
      insert into public.gts_field_members (organization_id, user_id, role, display_name, active) values
        (v_org, v_admin, 'admin', 'Conc Admin', true),
        (v_org, v_t1, 'technician', 'Tech Alpha', true),
        (v_org, v_t2, 'technician', 'Tech Beta', true);

      insert into public.gts_os_customers (id, organization_id, name, contact_name, contact_email, billing_address, payment_terms) values
        (v_dst, v_org, 'Master Conc Account', 'Lead', 'm@synth.local', '100 Main', 'Net 30'),
        (v_src, v_org, 'Source Conc Site', 'Site', 's@synth.local', '200 Oak', 'Net 30');

      perform set_config('request.jwt.claim.sub', v_admin::text, true);
      perform set_config('request.jwt.claim.role', 'authenticated', true);
      set local role authenticated;

      v_sched := public.gts_os_schedule_assignment_v2(
        v_org, array[v_t1, v_t2], current_date + 5, current_date + 5,
        '08:00', '16:00', 'project', 'confirmed', null, null, null,
        'CONC-SHIFT', '', '', null, array['Pull cable C17 to DMARC Location'],
        '100 Main St, Homer, GA 30547', 'Site Lead', '706-555-0199', 'lead@synth.local', '', ''
      );
    end $$;
    select id from public.gts_os_shift_tasks where organization_id = '99999999-0000-4000-8000-000000000001' limit 1;
  `);
  assert.equal(seed.code, 0, `Seed failed: ${seed.stderr}`);
  const taskId = seed.stdout.split(/\r?\n/).pop().trim();
  assert.ok(taskId.length === 36, `Expected valid task UUID, got: ${taskId}`);

  // 2. TRUE CONCURRENT MERGE RACE (2 separate DB sessions simultaneously)
  const mergeSql = (key) => `
    begin;
    select set_config('request.jwt.claim.sub', '99999999-0000-4000-8000-000000000011', true);
    select set_config('request.jwt.claim.role', 'authenticated', true);
    set local role authenticated;
    select public.gts_os_merge_customers(
      '99999999-0000-4000-8000-000000000001',
      '99999999-0000-4000-8000-000000000022',
      '99999999-0000-4000-8000-000000000021',
      '${key}', '{}'::jsonb, false, 1, 1
    );
    commit;
  `;

  const [m1, m2] = await Promise.all([runPsql(mergeSql("race-key-1")), runPsql(mergeSql("race-key-2"))]);
  const mergeSuccesses = [m1, m2].filter((r) => r.code === 0).length;
  const mergeRejections = [m1, m2].filter((r) => r.code !== 0).length;
  assert.equal(mergeSuccesses, 1, `Expected exactly 1 concurrent merge success (got ${mergeSuccesses}): m1=${m1.stderr}, m2=${m2.stderr}`);
  assert.equal(mergeRejections, 1, `Expected exactly 1 concurrent merge rejection (got ${mergeRejections})`);

  const restructureCount = await runPsql(
    `select count(*) from public.gts_os_customer_restructures where organization_id = '99999999-0000-4000-8000-000000000001';`,
  );
  assert.equal(restructureCount.stdout, "1", "Must record exactly 1 restructure ledger entry");

  // 3. TRUE CONCURRENT TASK COMPLETION RACE (Tech Alpha & Tech Beta in 2 separate DB sessions simultaneously)
  const toggleSql = (userId) => `
    begin;
    select set_config('request.jwt.claim.sub', '${userId}', true);
    select set_config('request.jwt.claim.role', 'authenticated', true);
    set local role authenticated;
    select public.gts_os_toggle_shift_task(
      '99999999-0000-4000-8000-000000000001',
      '${taskId}',
      true,
      null
    )::text;
    commit;
  `;

  const [t1, t2] = await Promise.all([
    runPsql(toggleSql("99999999-0000-4000-8000-000000000012")),
    runPsql(toggleSql("99999999-0000-4000-8000-000000000013")),
  ]);
  assert.equal(t1.code, 0, `Tech 1 concurrent toggle failed: ${t1.stderr}`);
  assert.equal(t2.code, 0, `Tech 2 concurrent toggle failed: ${t2.stderr}`);

  const r1 = JSON.parse(t1.stdout.split(/\r?\n/).find((l) => l.startsWith("{")));
  const r2 = JSON.parse(t2.stdout.split(/\r?\n/).find((l) => l.startsWith("{")));

  const alreadyFlags = [Boolean(r1.already_completed), Boolean(r2.already_completed)].sort();
  assert.deepEqual(alreadyFlags, [false, true], "Exactly one concurrent session must win completion and the other must receive already_completed=true");
  assert.equal(
    r1.task.completed_by_name,
    r2.task.completed_by_name,
    "Both sessions must agree on the winning technician's attribution",
  );

  // Cleanup synthetic concurrency org
  await runPsql(`
    delete from public.gts_field_organizations where id = '99999999-0000-4000-8000-000000000001';
    delete from auth.users where id in (
      '99999999-0000-4000-8000-000000000011',
      '99999999-0000-4000-8000-000000000012',
      '99999999-0000-4000-8000-000000000013'
    );
  `);

  console.log("PASS: True multi-connection concurrency tests for REQ-CL-09 merge & REQ-CL-10 task completion.");
}

main().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});

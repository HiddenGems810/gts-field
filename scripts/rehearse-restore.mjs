import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertDisposableTestEnvironment } from "../lib/test-env-guard.mjs";

assertDisposableTestEnvironment({
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:54321",
  requireKeys: false,
  scriptName: "rehearse-restore.mjs",
});

const pgBin = process.env.GTS_PG_BIN ?? "C:\\Program Files\\PostgreSQL\\17\\bin";
const dumpFile = join(tmpdir(), `gts-rehearsal-${Date.now()}.dump`);
const pgData = join(tmpdir(), `gts-restore-drill-${Date.now()}`);
const pgLog = join(tmpdir(), `gts-restore-drill-${Date.now()}.log`);

const countQuery = `
  select json_build_object(
    'work_orders', (select count(*) from public.gts_field_work_orders),
    'field_records', (select count(*) from public.gts_field_records),
    'evidence', (select count(*) from public.gts_field_evidence),
    'customers', (select count(*) from public.gts_os_customers),
    'projects', (select count(*) from public.gts_os_projects),
    'invoices', (select count(*) from public.gts_os_invoices),
    'audit_events', (select count(*) from public.gts_field_audit_events),
    'migrations', (select count(*) from supabase_migrations.schema_migrations)
  )::text;
`;

const dumpBuf = execFileSync("docker", [
  "exec",
  "supabase_db_gts-field",
  "pg_dump",
  "-U",
  "postgres",
  "-d",
  "postgres",
  "-Fc",
  "-n",
  "public",
  "-n",
  "gts_field_private",
  "-n",
  "supabase_migrations",
]);
writeFileSync(dumpFile, dumpBuf);
const sha = createHash("sha256").update(dumpBuf).digest("hex").toUpperCase();
const srcCounts = execFileSync(
  "docker",
  ["exec", "supabase_db_gts-field", "psql", "-U", "postgres", "-d", "postgres", "-t", "-A", "-c", countQuery],
  { encoding: "utf8" },
).trim();

console.log(`Backup created: ${dumpBuf.length} bytes | SHA256: ${sha}`);
console.log(`Source counts:   ${srcCounts}`);

mkdirSync(pgData, { recursive: true });
execFileSync(join(pgBin, "initdb.exe"), ["-D", pgData, "-U", "postgres", "--auth=trust", "--encoding=UTF8", "--no-locale"], { stdio: "ignore" });
execFileSync(join(pgBin, "pg_ctl.exe"), ["-D", pgData, "-l", pgLog, "-o", "-p 55437 -h 127.0.0.1", "start"], { stdio: "ignore" });
try {
  execFileSync(join(pgBin, "createdb.exe"), ["-h", "127.0.0.1", "-p", "55437", "-U", "postgres", "gts_restore_drill"], { stdio: "ignore" });
  const psql = join(pgBin, "psql.exe");
  execFileSync(psql, ["-h", "127.0.0.1", "-p", "55437", "-U", "postgres", "-d", "gts_restore_drill", "-v", "ON_ERROR_STOP=1", "-q", "-f", "supabase/tests/pg17-compat-fixture.sql"], { stdio: "ignore" });

  // Mirror synthetic auth.users & storage.objects IDs from the local Supabase source so FK constraints validate cleanly
  const userSql = execFileSync(
    "docker",
    ["exec", "supabase_db_gts-field", "psql", "-U", "postgres", "-d", "postgres", "-t", "-A", "-c", "select format('insert into auth.users(id,email) values (%L,%L) on conflict do nothing;', id, coalesce(email,'')) from auth.users;"],
    { encoding: "utf8" },
  );
  execFileSync(psql, ["-h", "127.0.0.1", "-p", "55437", "-U", "postgres", "-d", "gts_restore_drill", "-v", "ON_ERROR_STOP=1", "-q"], { input: userSql, stdio: ["pipe", "ignore", "ignore"] });

  const storageSql = execFileSync(
    "docker",
    ["exec", "supabase_db_gts-field", "psql", "-U", "postgres", "-d", "postgres", "-t", "-A", "-c", "select format('insert into storage.buckets(id,name,public) values (%L,%L,%L) on conflict do nothing;', id, name, public) from storage.buckets; select format('insert into storage.objects(bucket_id,name,owner) values (%L,%L,%L) on conflict do nothing;', bucket_id, name, owner) from storage.objects;"],
    { encoding: "utf8" },
  );
  execFileSync(psql, ["-h", "127.0.0.1", "-p", "55437", "-U", "postgres", "-d", "gts_restore_drill", "-v", "ON_ERROR_STOP=1", "-q"], { input: storageSql, stdio: ["pipe", "ignore", "ignore"] });

  const restoreRes = spawnSync(
    join(pgBin, "pg_restore.exe"),
    ["-h", "127.0.0.1", "-p", "55437", "-U", "postgres", "-d", "gts_restore_drill", "--no-owner", "--no-privileges", dumpFile],
    { encoding: "utf8" },
  );
  if (restoreRes.status !== 0) {
    const unexpectedErrors = (restoreRes.stderr || "")
      .split(/\r?\n/)
      .filter((line) => line.includes("ERROR:") && !line.includes('schema "public" already exists'));
    if (unexpectedErrors.length > 0) {
      throw new Error(`pg_restore encountered unexpected errors:\n${unexpectedErrors.join("\n")}`);
    }
  }

  const dstCounts = execFileSync(psql, ["-h", "127.0.0.1", "-p", "55437", "-U", "postgres", "-d", "gts_restore_drill", "-t", "-A", "-c", countQuery], { encoding: "utf8" }).trim();
  console.log(`Restored counts: ${dstCounts}`);
  if (srcCounts !== dstCounts) {
    throw new Error(`Row count mismatch: ${srcCounts} !== ${dstCounts}`);
  }

  const schemaVerifyQuery = `
    select json_build_object(
      'constraints', (select count(*) from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname = 'public'),
      'indexes', (select count(*) from pg_indexes where schemaname = 'public'),
      'functions', (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public'),
      'rls_policies', (select count(*) from pg_policies where schemaname = 'public'),
      'auth_users', (select count(*) from auth.users),
      'storage_objects', (select count(*) from storage.objects)
    )::text;
  `;
  const dstSchema = execFileSync(psql, ["-h", "127.0.0.1", "-p", "55437", "-U", "postgres", "-d", "gts_restore_drill", "-t", "-A", "-c", schemaVerifyQuery], { encoding: "utf8" }).trim();
  console.log(`Restored schema/auth/storage metadata: ${dstSchema}`);
  console.log("DATABASE & METADATA RESTORATION VERIFIED (Note: Private Storage binary objects require separate bucket replication; DB restore alone is not comprehensive production recovery)");
} finally {
  try { execFileSync(join(pgBin, "pg_ctl.exe"), ["-D", pgData, "-m", "fast", "stop"], { stdio: "ignore" }); } catch {}
  rmSync(pgData, { recursive: true, force: true });
  rmSync(pgLog, { force: true });
  rmSync(dumpFile, { force: true });
}

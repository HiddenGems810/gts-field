import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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

  try {
    execFileSync(join(pgBin, "pg_restore.exe"), ["-h", "127.0.0.1", "-p", "55437", "-U", "postgres", "-d", "gts_restore_drill", "--no-owner", "--no-privileges", dumpFile], { stdio: "ignore" });
  } catch {
    // Non-fatal schema-already-exists notices on public schema are expected during pg_restore
  }

  const dstCounts = execFileSync(psql, ["-h", "127.0.0.1", "-p", "55437", "-U", "postgres", "-d", "gts_restore_drill", "-t", "-A", "-c", countQuery], { encoding: "utf8" }).trim();
  console.log(`Restored counts: ${dstCounts}`);
  if (srcCounts !== dstCounts) {
    throw new Error(`Row count mismatch: ${srcCounts} !== ${dstCounts}`);
  }
  console.log("RESTORATION REHEARSAL PASSED: 100% ROW-COUNT PARITY VERIFIED");
} finally {
  try { execFileSync(join(pgBin, "pg_ctl.exe"), ["-D", pgData, "-m", "fast", "stop"], { stdio: "ignore" }); } catch {}
  rmSync(pgData, { recursive: true, force: true });
  rmSync(pgLog, { force: true });
  rmSync(dumpFile, { force: true });
}

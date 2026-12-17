import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = process.cwd();
const report = {
  generatedAt: new Date().toISOString(),
  branch: execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim(),
  commit: execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim(),
  gates: [],
  passed: true,
};

function runGate(name, command, args, options = {}) {
  const started = Date.now();
  const res = spawnSync(command, args, {
    cwd: root,
    encoding: "utf8",
    shell: process.platform === "win32" && !command.endsWith(".exe"),
    ...options,
  });
  const durationMs = Date.now() - started;
  const ok = res.status === 0;
  report.gates.push({
    name,
    command: `${command} ${args.join(" ")}`.trim(),
    exitCode: res.status ?? 1,
    passed: ok,
    durationMs,
    summary: (ok ? res.stdout : res.stderr || res.stdout).trim().split(/\r?\n/).slice(-5).join(" | "),
  });
  if (!ok) {
    report.passed = false;
    console.error(`FAIL [${name}] (exit ${res.status}):\n${res.stderr || res.stdout}`);
  } else {
    console.log(`PASS [${name}] (${durationMs}ms)`);
  }
  return ok;
}

// 1. Secret pattern scan across tracked repo files
{
  const started = Date.now();
  const files = execFileSync("git", ["ls-files"], { encoding: "utf8" }).trim().split(/\r?\n/).filter(Boolean);
  const patterns = [
    /sbp_[a-f0-9]{32,}/i,
    /sb_secret_[A-Za-z0-9_-]{20,}/,
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    /ghp_[A-Za-z0-9]{30,}/,
  ];
  const findings = [];
  for (const file of files) {
    if (file.endsWith(".png") || file.endsWith(".jpg") || file.endsWith(".ico") || file === "scripts/verify-sovereign.mjs") continue;
    try {
      const text = readFileSync(resolve(root, file), "utf8");
      for (const re of patterns) {
        if (re.test(text)) findings.push(`${file} matched ${re}`);
      }
    } catch {}
  }
  const ok = findings.length === 0;
  report.gates.push({
    name: "Secret Pattern Scan",
    command: "git ls-files pattern scan",
    exitCode: ok ? 0 : 1,
    passed: ok,
    durationMs: Date.now() - started,
    summary: ok ? `Scanned ${files.length} tracked files: 0 secret patterns` : findings.join("; "),
  });
  if (!ok) report.passed = false;
  console.log(`${ok ? "PASS" : "FAIL"} [Secret Pattern Scan] (${files.length} files)`);
}

// 2. Typecheck, Lint, Dead-Code Scan, Unit Tests, Dependency Audit, Build
runGate("TypeScript Strict Check", "npm", ["run", "typecheck"]);
runGate("ESLint (Next.js + TypeScript + React Hooks + A11y)", "npm", ["run", "lint"]);
runGate("Knip Dead-Code & Dependency Hygiene", "npm", ["run", "knip"]);
runGate("Domain & RBAC Unit Tests", "npm", ["test"]);
runGate("Dependency Vulnerability Scan", "npm", ["audit", "--audit-level=high"]);
runGate("Next.js Production Build", "npm", ["run", "build"]);

// 3. Disposable PostgreSQL 17 Migration Replay + Lifecycle + Red-Team + Parallel Concurrency Stress
const pgBin = process.env.GTS_PG_BIN ?? "C:\\Program Files\\PostgreSQL\\17\\bin";
const psqlExe = join(pgBin, process.platform === "win32" ? "psql.exe" : "psql");
if (existsSync(psqlExe)) {
  const pgData = join(tmpdir(), `gts-sovereign-ci-${Date.now()}`);
  const pgLog = join(tmpdir(), `gts-sovereign-ci-${Date.now()}.log`);
  const initdb = join(pgBin, process.platform === "win32" ? "initdb.exe" : "initdb");
  const pgCtl = join(pgBin, process.platform === "win32" ? "pg_ctl.exe" : "pg_ctl");
  const createdb = join(pgBin, process.platform === "win32" ? "createdb.exe" : "createdb");

  try {
    mkdirSync(pgData, { recursive: true });
    execFileSync(initdb, ["-D", pgData, "-U", "postgres", "--auth=trust", "--encoding=UTF8", "--no-locale"], { stdio: "ignore" });
    execFileSync(pgCtl, ["-D", pgData, "-l", pgLog, "-o", "-p 55433 -h 127.0.0.1", "start"], { stdio: "ignore" });
    execFileSync(createdb, ["-h", "127.0.0.1", "-p", "55433", "-U", "postgres", "gts_sovereign"], { stdio: "ignore" });

    const pgArgs = ["-h", "127.0.0.1", "-p", "55433", "-U", "postgres", "-d", "gts_sovereign", "-v", "ON_ERROR_STOP=1", "-q"];
    runGate("PG17 Compat Fixture", psqlExe, [...pgArgs, "-f", "supabase/tests/pg17-compat-fixture.sql"]);

    const migrations = readdirSync(resolve(root, "supabase/migrations")).filter((f) => f.endsWith(".sql")).sort();
    const migStarted = Date.now();
    let migOk = true;
    for (const file of migrations) {
      const r = spawnSync(psqlExe, [...pgArgs, "-f", join("supabase/migrations", file)], { cwd: root, encoding: "utf8" });
      if (r.status !== 0) {
        migOk = false;
        report.passed = false;
        console.error(`FAIL [Migration ${file}]: ${r.stderr}`);
        break;
      }
    }
    report.gates.push({
      name: "PG17 Full Migration Replay",
      command: `replay ${migrations.length} migrations`,
      exitCode: migOk ? 0 : 1,
      passed: migOk,
      durationMs: Date.now() - migStarted,
      summary: `${migrations.length} migrations replayed`,
    });
    if (migOk) console.log(`PASS [PG17 Full Migration Replay] (${migrations.length} migrations)`);

    runGate("SQL Atomic Closeout Suite", psqlExe, [...pgArgs, "-f", "supabase/tests/field_atomic_closeout.sql"]);
    runGate("SQL Sovereign Vertical Slice & Red-Team Suite", psqlExe, [...pgArgs, "-f", "supabase/tests/sovereign_vertical_slice.sql"]);
    runGate("SQL Client Refinements P0/P1 Acceptance Suite", psqlExe, [...pgArgs, "-f", "supabase/tests/client_refinements_p0.sql"]);
    runGate("SQL Customer Lifecycle & Shift Tasks Suite (C01-C10, T01-T16)", psqlExe, [...pgArgs, "-f", "supabase/tests/customer_lifecycle_shift_tasks.sql"]);
    runGate("SQL Consolidation, Classifications & Proposal Locations (CL09A, CL11, CL12)", psqlExe, [...pgArgs, "-f", "supabase/tests/cl09a_cl11_cl12.sql"]);
    runGate("SQL Live Job Costing & Post-Creation Contract Docs (CL06A, CL02A)", psqlExe, [...pgArgs, "-f", "supabase/tests/cl02a_cl06a_costing_docs.sql"]);
    runGate("SQL Employee Onboarding & Account Reactivation (ONB-01..ONB-14)", psqlExe, [...pgArgs, "-f", "supabase/tests/employee_onboarding_reactivation.sql"]);
    runGate("SQL Operational Readiness & Dispatch Accountability (REQ-CL-13)", psqlExe, [...pgArgs, "-f", "supabase/tests/cl13_operational_readiness.sql"]);
    runGate("PG17 Parallel Financial Concurrency Stress Test", "node", ["supabase/tests/concurrency-stress.mjs"], {
      env: { ...process.env, GTS_PSQL_BIN: psqlExe, GTS_PG_PORT: "55433", GTS_PG_DB: "gts_sovereign" },
    });
    runGate("PG17 True Multi-Connection CL-09 & CL-10 Concurrency Test", "node", ["supabase/tests/cl09-cl10-concurrency.mjs"], {
      env: { ...process.env, GTS_PSQL_BIN: psqlExe, GTS_PG_PORT: "55433", GTS_PG_DB: "gts_sovereign" },
    });
  } finally {
    try { execFileSync(pgCtl, ["-D", pgData, "-m", "fast", "stop"], { stdio: "ignore" }); } catch {}
    rmSync(pgData, { recursive: true, force: true });
    rmSync(pgLog, { force: true });
  }
} else {
  report.gates.push({
    name: "PG17 Isolated DB Suites",
    command: "psql unavailable",
    exitCode: 1,
    passed: false,
    durationMs: 0,
    summary: `PostgreSQL 17 binary not found at ${psqlExe}`,
  });
  report.passed = false;
}

// 4. Multi-viewport dual-theme Chromium smoke tests against local production server
{
  const srv = spawn(process.platform === "win32" ? "npx.cmd" : "npx", ["next", "start", "--hostname", "127.0.0.1", "--port", "3098"], {
    cwd: root,
    stdio: "ignore",
    shell: process.platform === "win32",
  });
  const waitReady = async () => {
    for (let i = 0; i < 30; i += 1) {
      try {
        const res = await fetch("http://127.0.0.1:3098/os");
        if (res.ok) return true;
      } catch {}
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  };
  const ready = await waitReady();
  try {
    if (!ready) throw new Error("Local Next.js server did not become ready on port 3098");
    runGate("Chromium Multi-Viewport Dual-Theme Smoke", "npm", ["run", "test:browser"], {
      env: { ...process.env, GTS_FIELD_SMOKE_URL: "http://127.0.0.1:3098" },
    });
    if (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY && process.env.GTS_LOCAL_SERVICE_KEY) {
      runGate("Native 30-Employee Company Simulation", "npm", ["run", "test:sim"]);
      runGate("Native 6-Role Playwright Browser E2E", "npm", ["run", "test:6role"], {
        env: { ...process.env, E2E_BASE_URL: "http://127.0.0.1:3098" },
      });
    }
  } finally {
    if (srv.pid) {
      if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(srv.pid), "/T", "/F"], { stdio: "ignore" });
      else srv.kill("SIGKILL");
    }
  }
}

writeFileSync(resolve(root, "docs/verification-report.json"), JSON.stringify(report, null, 2) + "\n");
console.log(`\nVerification report written to docs/verification-report.json (passed=${report.passed})`);
process.exit(report.passed ? 0 : 1);

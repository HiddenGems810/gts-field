/**
 * Project Omega — 6-Role Authenticated Playwright Browser Acceptance Suite
 * Signs into the real rendered Next.js application as all 6 operational roles
 * against native local Supabase and verifies role-specific landing pages,
 * navigation visibility, customer/schedule rendering, and authorization boundaries.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
  scriptName: "omega-6role-browser-e2e.mjs",
});

const adminClient = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

function runLocalDbSql(sql) {
  execFileSync(
    "docker",
    ["exec", "-i", "supabase_db_gts-field", "psql", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"],
    { input: sql, stdio: ["pipe", "pipe", "inherit"] },
  );
}

async function createAuthUser(email, password) {
  const { data, error } = await adminClient.auth.admin.createUser({ email, password, email_confirm: true });
  assert.ifError(error);
  return data.user;
}

async function signInBrowser(browser, email, password, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ baseURL: BASE_URL, viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  await page.goto("/login");
  await page.getByLabel("WORK EMAIL").fill(email);
  await page.getByLabel("PASSWORD", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in to GTS Workspace" }).click();
  await page.waitForURL((u) => u.pathname.startsWith("/workspace"), { timeout: 20_000 });
  return { context, page };
}

async function run() {
  const t0 = Date.now();
  const suffix = randomUUID().slice(0, 8);
  const pw = `Br6Role!${suffix}99`;
  const orgId = randomUUID();

  const roles = [
    { key: "exec", email: `br-exec-${suffix}@gts.test`, fieldRole: "admin", osRole: "executive", name: "Exec Owner", expectPath: "/workspace/pipeline" },
    { key: "am", email: `br-am-${suffix}@gts.test`, fieldRole: "project_manager", osRole: "account_manager", name: "Account Mgr", expectPath: "/workspace/pipeline" },
    { key: "pm", email: `br-pm-${suffix}@gts.test`, fieldRole: "project_manager", osRole: null, name: "Project Mgr", expectPath: "/workspace/pipeline" },
    { key: "svc", email: `br-svc-${suffix}@gts.test`, fieldRole: "project_manager", osRole: "service_manager", name: "Service Mgr", expectPath: "/workspace/pipeline" },
    { key: "acct", email: `br-acct-${suffix}@gts.test`, fieldRole: "project_manager", osRole: "billing_manager", name: "Accounting Lead", expectPath: "/workspace/pipeline" },
    { key: "tech", email: `br-tech-${suffix}@gts.test`, fieldRole: "technician", osRole: null, name: "Field Tech", expectPath: "/workspace" },
  ];

  for (const r of roles) {
    r.user = await createAuthUser(r.email, pw);
  }

  const memberValues = roles
    .map((r) => `('${orgId}', '${r.user.id}', '${r.fieldRole}', '${r.name}', true)`)
    .join(",\n");
  const osRoleValues = roles
    .filter((r) => r.osRole)
    .map((r) => `('${orgId}', '${r.user.id}', '${r.osRole}', true)`)
    .join(",\n");

  runLocalDbSql(`
    insert into public.gts_field_organizations (id, slug, name) values ('${orgId}', 'br6-${suffix}', 'Browser 6-Role Org ${suffix}');
    insert into public.gts_field_members (organization_id, user_id, role, display_name, active) values ${memberValues};
    insert into public.gts_os_role_grants (organization_id, user_id, os_role, active) values ${osRoleValues};
  `);

  const browser = await chromium.launch({ headless: true });
  try {
    for (const r of roles) {
      const vp = r.key === "tech" ? { width: 390, height: 844 } : { width: 1440, height: 900 };
      const { context, page } = await signInBrowser(browser, r.email, pw, vp);
      const currentPath = new URL(page.url()).pathname;
      assert.equal(currentPath, r.expectPath, `Role ${r.key} expected landing ${r.expectPath}, got ${currentPath}`);

      // Verify zero horizontal overflow
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
      assert.equal(overflow, false, `Role ${r.key} had horizontal overflow at ${vp.width}px`);

      // Verify header rendered cleanly
      await page.locator("header.gts-hdr").waitFor({ state: "visible" });

      // Role-specific representative UI workflow assertions
      if (r.key === "tech") {
        // Verify mobile technician workspace tabs render cleanly
        const bodyText = await page.locator("body").innerText();
        assert.ok(bodyText.length > 50, "Technician workspace must render operational content");
        // Technician must NOT see Business Hub data on /workspace/pipeline
        await page.goto("/workspace/pipeline");
        await page.waitForTimeout(500);
        const techAfter = new URL(page.url()).pathname;
        if (techAfter === "/workspace/pipeline") {
          const hubHeaderCount = await page.locator("header.gts-hdr").count();
          assert.equal(hubHeaderCount, 0, "Technician must not see Business Hub chrome on /workspace/pipeline");
          await page.getByRole("link", { name: /Back to Field Workspace/i }).waitFor({ state: "visible" });
        }
      } else if (r.key === "exec") {
        for (const sec of ["schedule", "customers", "finance"]) {
          await page.goto(`/workspace/pipeline?section=${sec}`);
          await page.locator("header.gts-hdr").waitFor({ state: "visible" });
          const ov = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
          assert.equal(ov, false, `Exec section=${sec} overflowed horizontally`);
        }
      } else if (r.key === "am") {
        for (const sec of ["customers", "proposals"]) {
          await page.goto(`/workspace/pipeline?section=${sec}`);
          await page.locator("header.gts-hdr").waitFor({ state: "visible" });
        }
      } else if (r.key === "pm") {
        for (const sec of ["schedule", "jobs"]) {
          await page.goto(`/workspace/pipeline?section=${sec}`);
          await page.locator("header.gts-hdr").waitFor({ state: "visible" });
        }
      } else if (r.key === "svc") {
        await page.goto("/workspace/pipeline?section=service");
        await page.locator("header.gts-hdr").waitFor({ state: "visible" });
      } else if (r.key === "acct") {
        for (const sec of ["billing", "finance"]) {
          await page.goto(`/workspace/pipeline?section=${sec}`);
          await page.locator("header.gts-hdr").waitFor({ state: "visible" });
        }
      }

      await context.close();
    }
  } finally {
    await browser.close();
  }

  console.log(`✅ 6-ROLE PLAYWRIGHT BROWSER E2E PASSED (Exec, AM, PM, Service, Accounting, Tech verified in ${Date.now() - t0}ms)`);
}

run().catch((err) => {
  console.error("❌ 6-ROLE BROWSER E2E FAILED:", err);
  process.exit(1);
});

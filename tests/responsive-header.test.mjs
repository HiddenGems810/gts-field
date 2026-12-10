/**
 * Project Omega — P0 Responsive Header Architecture Verification Suite
 * Tests ALL 23 required viewport widths (320px -> 3440px), light & dark themes,
 * portrait & landscape, 100%-200% zoom, long names, continuous resize, keyboard
 * dismissal/focus restoration, and zero clipping/overlap via actual DOM rects.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";

const BASE_URL = process.env.E2E_BASE_URL || "http://127.0.0.1:3098";
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "http://127.0.0.1:54321";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SERVICE_KEY = process.env.GTS_LOCAL_SERVICE_KEY;
const ARTIFACT_DIR = process.env.HEADER_ARTIFACT_DIR || "";

assert.ok(ANON_KEY && SERVICE_KEY, "Set NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and GTS_LOCAL_SERVICE_KEY");

const ALL_23_WIDTHS = [
  320, 360, 375, 390, 414, 430, 480, 540, 600, 640,
  768, 820, 912, 1024, 1152, 1280, 1366, 1440, 1536,
  1600, 1920, 2560, 3440,
];

function runLocalDbSql(sql) {
  execFileSync("docker", ["exec", "-i", "supabase_db_gts-field", "psql", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"], {
    input: sql,
    stdio: ["pipe", "pipe", "inherit"],
  });
}

async function assertHeaderGeometry(page, label, { expectDrawer = true } = {}) {
  await page.waitForTimeout(90);
  const metrics = await page.evaluate(() => {
    const docOverflow = document.documentElement.scrollWidth - window.innerWidth;
    const hdr = document.querySelector("header.gts-hdr");
    if (!hdr) return { missing: true };
    const hdrRect = hdr.getBoundingClientRect();
    const hdrOverflow = hdr.scrollWidth - hdr.clientWidth;

    const brandImg = hdr.querySelector(".gts-hdr-brand img");
    const brandRect = brandImg ? brandImg.getBoundingClientRect() : null;
    const brandRatio = brandRect && brandRect.height > 0 ? brandRect.width / brandRect.height : 0;

    const leftRect = hdr.querySelector(".gts-hdr-left")?.getBoundingClientRect() ?? null;
    const rightRect = hdr.querySelector(".gts-hdr-right")?.getBoundingClientRect() ?? null;

    const navButtons = Array.from(hdr.querySelectorAll(".gts-hdr-nav .gts-nav-item")).map((el) => {
      const r = el.getBoundingClientRect();
      return {
        text: (el.textContent || "").trim(),
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      };
    });

    const drawerBtn = hdr.querySelector(".gts-drawer-trigger");
    const drawerRect = drawerBtn ? drawerBtn.getBoundingClientRect() : null;
    const accountBtn = hdr.querySelector(".gts-account-btn");
    const accountRect = accountBtn ? accountBtn.getBoundingClientRect() : null;

    return {
      missing: false,
      innerWidth: window.innerWidth,
      docOverflow,
      hdrOverflow,
      hdrHeight: hdrRect.height,
      hdrLeft: hdrRect.left,
      hdrRight: hdrRect.right,
      brandRatio,
      leftRight: leftRect?.right ?? 0,
      rightLeft: rightRect?.left ?? 0,
      rightRight: rightRect?.right ?? 0,
      navButtons,
      drawerRect: drawerRect ? { width: drawerRect.width, height: drawerRect.height, right: drawerRect.right } : null,
      accountRect: accountRect ? { width: accountRect.width, height: accountRect.height, right: accountRect.right } : null,
    };
  });

  assert.equal(metrics.missing, false, `[${label}] Missing header.gts-hdr`);
  assert.ok(metrics.docOverflow <= 1, `[${label}] Document horizontal overflow: ${metrics.docOverflow}px`);
  assert.ok(metrics.hdrOverflow <= 1, `[${label}] Header overflow: ${metrics.hdrOverflow}px`);
  assert.ok(metrics.hdrHeight <= 82, `[${label}] Header wrapped to multi-row (${metrics.hdrHeight}px)`);
  assert.ok(Math.abs(metrics.brandRatio - 493 / 105) < 0.35, `[${label}] Brand logo distorted (ratio=${metrics.brandRatio.toFixed(2)})`);
  assert.ok(metrics.accountRect && metrics.accountRect.right <= metrics.innerWidth + 1, `[${label}] Account control clipped off-screen`);
  assert.ok(metrics.leftRight <= metrics.rightLeft + 1, `[${label}] Brand region overlapped right controls`);

  if (metrics.innerWidth <= 767) {
    if (expectDrawer) {
      assert.ok(metrics.drawerRect, `[${label}] Mobile drawer trigger missing at ${metrics.innerWidth}px`);
      assert.ok(metrics.drawerRect.width >= 44 && metrics.drawerRect.height >= 44, `[${label}] Mobile drawer trigger smaller than 44x44`);
    }
    assert.equal(metrics.navButtons.length, 0, `[${label}] Inline nav should collapse to drawer on mobile`);
  } else {
    // Verify zero overlap & zero clipping on every visible nav button
    for (let i = 0; i < metrics.navButtons.length; i += 1) {
      const btn = metrics.navButtons[i];
      assert.ok(btn.left >= metrics.leftRight - 1, `[${label}] Nav "${btn.text}" overlapped brand logo (${btn.left} < ${metrics.leftRight})`);
      assert.ok(btn.right <= metrics.rightLeft + 1, `[${label}] Nav "${btn.text}" overlapped right controls (${btn.right} > ${metrics.rightLeft})`);
      assert.ok(btn.scrollWidth <= btn.clientWidth + 2, `[${label}] Nav "${btn.text}" label clipped (${btn.scrollWidth} > ${btn.clientWidth})`);
      if (i > 0) {
        assert.ok(btn.left >= metrics.navButtons[i - 1].right - 1, `[${label}] Adjacent nav buttons overlapped`);
      }
    }
  }

  return metrics;
}

async function run() {
  const suffix = randomUUID().slice(0, 8);
  const pw = `HdrTest!${suffix}99`;
  const orgId = randomUUID();
  const adminClient = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

  const email = `hdr-admin-${suffix}@omega.test`;
  const { data: created, error } = await adminClient.auth.admin.createUser({ email, password: pw, email_confirm: true });
  assert.ok(!error && created.user, `Failed to create test admin: ${error?.message}`);

  // Stress test with an unusually long employee name!
  runLocalDbSql(`
    insert into public.gts_field_organizations (id, slug, name) values ('${orgId}', 'hdr-org-${suffix}', 'GTS Header QA ${suffix}');
    insert into public.gts_field_members (organization_id, user_id, role, display_name, active)
    values ('${orgId}', '${created.user.id}', 'admin', 'Bartholomew Montgomery-Worthington III', true);
  `);

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);

    await page.goto("/login");
    await page.getByLabel("WORK EMAIL").fill(email);
    await page.getByLabel("PASSWORD", { exact: true }).fill(pw);
    await page.getByRole("button", { name: "Sign in to GTS Workspace" }).click();
    await page.waitForURL((u) => u.pathname === "/workspace/pipeline");

    // 1. Verify ALL 23 viewport widths (Dark Mode) + continuous resizing
    for (const width of ALL_23_WIDTHS) {
      const height = width <= 640 ? 844 : 900;
      await page.setViewportSize({ width, height });
      await assertHeaderGeometry(page, `dark-${width}x${height}`);

      if (ARTIFACT_DIR && [375, 768, 1280, 1440, 2560].includes(width)) {
        fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
        await page.screenshot({
          path: path.join(ARTIFACT_DIR, `header-${width}-dark.png`),
          clip: { x: 0, y: 0, width, height: Math.min(240, height) },
        });
      }
    }

    // 2. Verify Portrait & Landscape Orientations
    for (const [w, h] of [[390, 844], [844, 390], [768, 1024], [1024, 768]]) {
      await page.setViewportSize({ width: w, height: h });
      await assertHeaderGeometry(page, `orient-${w}x${h}`);
    }

    // 3. Verify Light Mode at representative widths + capture Light screenshot
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator("header.gts-hdr .theme-toggle").click();
    await page.waitForTimeout(80);
    for (const width of [320, 375, 768, 1024, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await assertHeaderGeometry(page, `light-${width}`);
    }
    if (ARTIFACT_DIR) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForTimeout(80);
      await page.screenshot({
        path: path.join(ARTIFACT_DIR, "header-1440-light.png"),
        clip: { x: 0, y: 0, width: 1440, height: 240 },
      });
    }

    // 4. Verify Zoom 100%, 125%, 150%, 200% on 1440px desktop (equivalent effective CSS widths)
    for (const zoomPct of [100, 125, 150, 200]) {
      const effectiveWidth = Math.round(1440 / (zoomPct / 100));
      await page.setViewportSize({ width: effectiveWidth, height: 900 });
      await assertHeaderGeometry(page, `zoom-${zoomPct}pct-eff-${effectiveWidth}`);
    }

    // 5. Functional & Accessibility checks: More Menu + Escape focus restore at 1024px
    await page.setViewportSize({ width: 1024, height: 900 });
    await page.waitForTimeout(100);
    const moreBtn = page.locator("header.gts-hdr .gts-hdr-nav .gts-nav-more-btn");
    assert.ok(await moreBtn.isVisible(), "More button must appear when 9 destinations exceed 1024px");
    await moreBtn.click();
    await page.locator("#gts-more-nav-menu").waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await page.locator("#gts-more-nav-menu").waitFor({ state: "hidden" });
    const focusedMore = await moreBtn.evaluate((el) => document.activeElement === el);
    assert.equal(focusedMore, true, "Escape must restore focus to More trigger");

    // 6. Consolidated Account Menu + Escape focus restore
    const acctBtn = page.locator("header.gts-hdr .gts-account-btn");
    await acctBtn.click();
    await page.locator("#gts-account-menu").waitFor({ state: "visible" });
    const acctText = await page.locator("#gts-account-menu").textContent();
    assert.ok(acctText.includes("Bartholomew Montgomery-Worthington III"), "Account menu must show full unwrapped name");
    assert.ok(acctText.includes("Sign out"), "Account menu must include Sign out");
    await page.keyboard.press("Escape");
    await page.locator("#gts-account-menu").waitFor({ state: "hidden" });
    const focusedAcct = await acctBtn.evaluate((el) => document.activeElement === el);
    assert.equal(focusedAcct, true, "Escape must restore focus to Account trigger");

    // 7. Mobile Drawer at 375px: opens, shows ALL 9 destinations, activates destination, Escape closes
    await page.setViewportSize({ width: 375, height: 844 });
    await page.waitForTimeout(100);
    const drawerTrigger = page.locator("header.gts-hdr .gts-drawer-trigger");
    await drawerTrigger.click();
    await page.locator("#gts-mobile-nav-drawer").waitFor({ state: "visible" });
    const drawerItemsCount = await page.locator("#gts-mobile-nav-drawer .gts-drawer-item").count();
    assert.equal(drawerItemsCount, 9, `Expected all 9 destinations in mobile drawer, got ${drawerItemsCount}`);
    await page.keyboard.press("Escape");
    await page.locator("#gts-mobile-nav-drawer").waitFor({ state: "hidden" });
    const focusedDrawer = await drawerTrigger.evaluate((el) => document.activeElement === el);
    assert.equal(focusedDrawer, true, "Escape must restore focus to Mobile Drawer trigger");

    // 8. Also verify Field Jobs route (/workspace) uses canonical header cleanly at mobile & desktop
    await page.goto("/workspace");
    await page.waitForSelector("header.gts-hdr");
    for (const width of [320, 375, 768, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await assertHeaderGeometry(page, `workspace-${width}`, { expectDrawer: false });
    }

    console.log("✅ RESPONSIVE HEADER MATRIX PASSED: 23/23 widths, light/dark, portrait/landscape, 100%-200% zoom, long-name stress, keyboard/a11y & /workspace");
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error("❌ RESPONSIVE HEADER VERIFICATION FAILED:", err);
  process.exit(1);
});

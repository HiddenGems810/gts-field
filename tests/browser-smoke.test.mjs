import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright";

const baseURL = process.env.GTS_FIELD_SMOKE_URL ?? "http://127.0.0.1:3000";
const screenshotDirectory = process.env.GTS_FIELD_SMOKE_SCREENSHOTS;
const viewports = [320, 375, 390, 430, 768, 1024, 1280, 1440];
let browser;

before(async () => {
  browser = await chromium.launch();
  if (screenshotDirectory) await mkdir(screenshotDirectory, { recursive: true });
});

after(async () => {
  await browser?.close();
});

for (const width of viewports) {
  for (const theme of ["dark", "light"]) {
    test(`OS sandbox fits ${width}px in ${theme} theme`, async (context) => {
      const page = await browser.newPage({
        baseURL,
        viewport: { width, height: 900 },
        reducedMotion: "reduce",
      });
      context.after(() => page.close());
      page.setDefaultTimeout(8_000);
      const runtimeErrors = [];
      page.on("pageerror", (error) => runtimeErrors.push(error.message));

      const response = await page.goto("/os");
      assert.equal(response?.status(), 200);
      const themeToggle = page.getByRole("button", { name: "Light mode" });
      await themeToggle.waitFor();
      await page.getByText("Loading workspace…", { exact: true }).waitFor({ state: "hidden" });
      if (theme === "light") {
        await themeToggle.click();
        await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
      }
      assert.equal(await themeToggle.getAttribute("aria-pressed"), String(theme === "light"));
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme ?? "dark"), theme);

      await page.getByText("Billed Less Recorded Costs", { exact: true }).waitFor();
      const unsettledProject = page.getByRole("row", { name: /DEMO-1043/ });
      await unsettledProject.getByRole("cell", { name: "Awaiting approved costs", exact: true }).waitFor();
      assert.equal(await unsettledProject.getByRole("cell", { name: "Unavailable", exact: true }).count(), 1);
      assert.equal(await page.getByText("Completed-Project Gross Profit", { exact: true }).count(), 0);
      assert.ok(await page.getByText(/LOCAL MODE/).isVisible());

      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const dimensions = await page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        document: document.documentElement.scrollWidth,
      }));
      assert.equal(dimensions.viewport, width);
      assert.ok(dimensions.document <= dimensions.viewport + 1, `${dimensions.document}px page at ${width}px`);
      assert.deepEqual(runtimeErrors, []);

      if (screenshotDirectory && (width === 390 || width === 1440)) {
        await page.screenshot({
          path: join(screenshotDirectory, `gts-sovereign-os-${width}-${theme}.png`),
          timeout: 30_000,
        });
      }
    });
  }
}

test("the OS theme switch works by keyboard and persists after reload", async (context) => {
  const page = await browser.newPage({ baseURL, viewport: { width: 390, height: 844 } });
  context.after(() => page.close());
  page.setDefaultTimeout(8_000);
  await page.goto("/os");
  const themeToggle = page.getByRole("button", { name: "Light mode" });
  await themeToggle.waitFor();
  await page.getByText("Loading workspace…", { exact: true }).waitFor({ state: "hidden" });

  const tabStops = [];
  for (let index = 0; index < 16; index += 1) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(() => {
      const element = document.activeElement;
      return {
        label: element?.getAttribute("aria-label") || element?.textContent?.trim() || element?.tagName,
        visibleOutline: Boolean(element?.matches(":focus-visible") &&
          getComputedStyle(element).outlineStyle !== "none" && parseFloat(getComputedStyle(element).outlineWidth) > 0),
      };
    });
    tabStops.push(stop.label);
    if (stop.label === "Light mode") {
      assert.ok(stop.visibleOutline, "The theme switch should show keyboard focus");
      break;
    }
  }
  assert.equal(tabStops.at(-1), "Light mode", `Tab stops: ${tabStops.join(", ")}`);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
  await page.reload();
  await themeToggle.waitFor();
  assert.equal(await themeToggle.getAttribute("aria-pressed"), "true");
});

test("Finance withholds provisional margin until approved costs are available", async (context) => {
  const page = await browser.newPage({ baseURL, viewport: { width: 390, height: 844 } });
  context.after(() => page.close());
  page.setDefaultTimeout(8_000);
  await page.goto("/os");
  await page.getByText("Loading workspace…", { exact: true }).waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "04 Finance", exact: true }).click();
  await page.getByRole("combobox", { name: "Project", exact: true }).selectOption("prj-1043");
  await page.getByText("Awaiting approved costs", { exact: true }).waitFor();

  if (screenshotDirectory) {
    await page.screenshot({
      path: join(screenshotDirectory, "gts-sovereign-finance-390-dark.png"),
      timeout: 30_000,
    });
  }
});

test("a signed-out visitor does not receive authenticated workspace content", async (context) => {
  const page = await browser.newPage({ baseURL });
  context.after(() => page.close());
  page.setDefaultTimeout(8_000);
  const response = await page.goto("/workspace");
  assert.equal(response?.status(), 200);
  const pathname = new URL(page.url()).pathname;

  if (pathname === "/login") {
    await page.getByRole("heading", { name: "Sign in to GTS Workspace." }).waitFor();
    context.diagnostic("Configured deployment redirects to sign-in.");
  } else {
    assert.notEqual(process.env.GTS_FIELD_EXPECT_CONFIGURED, "1", "Expected signed-out redirect on a configured deployment");
    assert.equal(pathname, "/workspace");
    await page.getByRole("heading", { name: "Connect the GTS Field project." }).waitFor();
    context.diagnostic("Unconfigured local build displays setup boundary.");
  }
});

test("a signed-out visitor cannot access /workspace/pipeline commercial billing", async (context) => {
  const page = await browser.newPage({ baseURL });
  context.after(() => page.close());
  page.setDefaultTimeout(8_000);
  const response = await page.goto("/workspace/pipeline");
  assert.equal(response?.status(), 200);
  const pathname = new URL(page.url()).pathname;

  if (pathname === "/login") {
    await page.getByRole("heading", { name: "Sign in to GTS Workspace." }).waitFor();
  } else {
    assert.equal(pathname, "/workspace/pipeline");
    await page.getByRole("heading", { name: "Connect the GTS database." }).waitFor();
  }
});

test("login screen removes magic link and supports password reset toggle cleanly on mobile", async (context) => {
  const page = await browser.newPage({ baseURL, viewport: { width: 390, height: 844 } });
  context.after(() => page.close());
  page.setDefaultTimeout(8_000);
  const response = await page.goto("/login");
  assert.equal(response?.status(), 200);
  const magicTabs = await page.getByRole("tab", { name: /magic link/i }).count();
  assert.equal(magicTabs, 0, "Magic link tab should be removed");
  const resetToggle = page.getByRole("button", { name: "Forgot or need to set a password?" });
  if (await resetToggle.count()) {
    await resetToggle.click();
    await page.getByRole("heading", { name: "Set or reset your password." }).waitFor();
    await page.getByRole("button", { name: "Back to password sign-in" }).click();
    await page.getByRole("heading", { name: "Sign in to GTS Workspace." }).waitFor();
  }
  const dims = await page.evaluate(() => ({ vw: document.documentElement.clientWidth, sw: document.documentElement.scrollWidth }));
  assert.ok(dims.sw <= dims.vw + 1, `Login overflowed mobile viewport: ${dims.sw}px > ${dims.vw}px`);
});

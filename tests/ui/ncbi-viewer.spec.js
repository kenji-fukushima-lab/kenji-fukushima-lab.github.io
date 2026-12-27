const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");

const scriptUrl = "https://www.ncbi.nlm.nih.gov/projects/sviewer/js/sviewer.js";
const genomes = fs.readFileSync(path.join(__dirname, "../../_data/genomes.yml"), "utf8");
const viewerIds = Array.from(genomes.matchAll(/^- id: ([\w-]+)$/gm), ([, id]) => `ncbi-sv-${id}`);
const firstSpecies = genomes.match(/^  species: (.+)$/m)[1];
const mockViewer = `window.viewerLoads = []; window.SeqView = { App: class {
  static findAppByDivId() { return null; }
  constructor(id) { this.id = id; }
  load() { window.viewerLoads.push(this.id); }
} };`;

test("NCBI viewers retry failed downloads and share the loaded script at /ja/resources/", async ({ page }) => {
  let attempts = 0;
  await page.route(scriptUrl, async (route) => {
    attempts += 1;
    if (attempts === 1) return route.abort();
    await route.fulfill({ contentType: "application/javascript", body: mockViewer });
  });
  await page.goto("/ja/resources/");
  const buttons = page.locator("[data-ncbi-load]");
  const first = buttons.first();
  const viewer = page.locator(`#${viewerIds[0]}`);
  expect(attempts).toBe(0);
  await first.focus();
  await first.press("Enter");
  await expect(page.locator("[data-ncbi-error]").first()).toBeVisible();
  await expect(viewer).toBeHidden();
  await expect(first).toBeEnabled();
  await expect(first).toBeFocused();
  await expect(first).toHaveAccessibleName(`インタラクティブビューアを読み込む ${firstSpecies}`);
  await first.press("Enter");
  await expect(page.locator(`[data-ncbi-load="${viewerIds[0]}"]`)).toHaveCount(0);
  await expect(page.locator("[data-ncbi-error]").first()).toBeHidden();
  await expect(viewer).toBeFocused();
  for (const id of viewerIds.slice(1)) {
    const button = page.locator(`[data-ncbi-load="${id}"]`);
    await button.click();
    await expect(button).toHaveCount(0);
    await expect(page.locator(`#${id}`)).not.toHaveAttribute("hidden");
  }
  await expect(buttons).toHaveCount(0);
  expect(attempts).toBe(2);
  expect(await page.evaluate(() => window.viewerLoads)).toEqual(viewerIds);
});

test("a stalled viewer download times out for all waiting buttons and does not steal focus", async ({ page }) => {
  await page.clock.install();
  const pending = [];
  await page.route(scriptUrl, (route) => {
    pending.push(route);
  });
  await page.goto("/resources/");
  const buttons = page.locator("[data-ncbi-load]");
  await buttons.first().click();
  await buttons.nth(1).click();
  await expect.poll(() => pending.length).toBe(1);
  await page.clock.fastForward(16000);
  await expect(page.locator("[data-ncbi-error]:visible")).toHaveCount(2);
  await expect(page.locator(".SeqViewerApp:visible")).toHaveCount(0);
  await expect(buttons.first()).toBeEnabled();
  await expect(buttons.nth(1)).toBeEnabled();
  await pending[0].abort();

  await buttons.first().click();
  await expect.poll(() => pending.length).toBe(2);
  await expect(buttons.first()).toBeDisabled();
  await expect(page.locator(".ncbi-genome-actions").first().getByRole("status").getByText("Loading viewer…")).toBeVisible();
  const other = page.locator(`[data-ncbi-load="${viewerIds[2]}"]`);
  await other.focus();
  await pending[1].fulfill({ contentType: "application/javascript", body: mockViewer });
  await expect(page.locator(`[data-ncbi-load="${viewerIds[0]}"]`)).toHaveCount(0);
  await expect(page.locator(`#${viewerIds[0]}`)).toBeVisible();
  await expect(other).toBeFocused();
  await expect(page.locator("[data-ncbi-error]:visible")).toHaveCount(1);
  expect(await page.evaluate(() => window.viewerLoads)).toEqual([viewerIds[0]]);
});

test("a script without the viewer API can be retried after initialization times out", async ({ page }) => {
  await page.clock.install();
  let attempts = 0;
  await page.route(scriptUrl, (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: ++attempts === 1 ? "window.incomplete = true;" : `setTimeout(() => { ${mockViewer} }, 250);`,
    })
  );
  await page.goto("/resources/");
  const first = page.locator("[data-ncbi-load]").first();
  await first.click();
  await page.waitForFunction(() => window.incomplete);
  await page.clock.fastForward(16000);
  await expect(page.locator("[data-ncbi-error]").first()).toBeVisible();
  await first.click();
  await expect.poll(() => attempts).toBe(2);
  await expect(page.locator(`#${viewerIds[0]}`)).toBeFocused();
  expect(await page.evaluate(() => window.viewerLoads)).toEqual([viewerIds[0]]);
});

test.describe("resources without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  for (const path of ["/resources/", "/ja/resources/"]) {
    test(`keeps direct links and hides inactive viewer buttons on ${path}`, async ({ page }) => {
      await page.goto(path);
      await expect(
        page.locator('a[href="https://github.com/kenji-fukushima-lab/kenji-fukushima-lab.github.io/issues/new?template=6_genome_resource.yml"]')
      ).toBeVisible();
      await expect(page.locator("[data-ncbi-load]:visible")).toHaveCount(0);
      await expect(page.locator('.ncbi-genome-embed a[href*="/datasets/genome/"]:visible')).toHaveCount(viewerIds.length);
    });
  }
});

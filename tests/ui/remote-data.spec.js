const { test, expect } = require("@playwright/test");

for (const count of [0, 23]) {
  test(`Crossref caches a count of ${count} across reloads and refreshes expired results`, async ({ page }) => {
    await page.clock.install();
    let calls = 0;
    await page.route("https://api.crossref.org/works/**", async (route) => {
      calls++;
      await route.fulfill({ json: { message: { "is-referenced-by-count": count } } });
    });
    await page.goto("/publications/", { waitUntil: "domcontentloaded" });
    const sort = page.locator("#pub-sort");
    await sort.selectOption("crossref-citations");
    await expect.poll(() => calls).toBeGreaterThan(0);
    await expect(page.locator("#pub-badge-status")).toContainText("Citation counts refreshed.");
    expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("crossref-count:")).length)).toBe(calls);
    const initialCalls = calls;
    await page.reload({ waitUntil: "domcontentloaded" });
    await sort.selectOption("crossref-citations");
    await expect(page.locator("#publications-results .publication-entry").first()).toBeVisible();
    await page.waitForTimeout(100);
    expect(calls).toBe(initialCalls);
    await page.clock.fastForward(24 * 60 * 60_000 + 1);
    await page.reload({ waitUntil: "domcontentloaded" });
    await sort.selectOption("crossref-citations");
    await expect.poll(() => calls).toBeGreaterThan(initialCalls);
  });
}

test("Crossref failures have a short retry interval and never masquerade as a known zero", async ({ page }) => {
  await page.clock.install();
  let calls = 0;
  await page.route("https://api.crossref.org/works/**", async (route) => {
    calls++;
    await route.fulfill({ status: 503, body: "" });
  });
  await page.goto("/publications/", { waitUntil: "domcontentloaded" });
  await page.locator("#pub-sort").selectOption("crossref-citations");
  await expect.poll(() => calls).toBeGreaterThan(0);
  await expect(page.locator("#pub-badge-status")).toContainText("Citation counts refreshed.");
  expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("crossref-count:")).length)).toBe(calls);
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage)
        .filter((key) => key.startsWith("crossref-count:"))
        .every((key) => JSON.parse(localStorage.getItem(key)).count === null)
    )
  ).toBe(true);
  const initialCalls = calls;
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator("#pub-sort").selectOption("crossref-citations");
  await page.waitForTimeout(100);
  expect(calls).toBe(initialCalls);
  await page.clock.fastForward(60_001);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator("#pub-sort").selectOption("crossref-citations");
  await expect.poll(() => calls).toBeGreaterThan(initialCalls);
});

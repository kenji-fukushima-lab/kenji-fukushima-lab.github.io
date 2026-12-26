const { test, expect } = require("@playwright/test");

for (const count of [0, 23]) {
  test(`Crossref caches a count of ${count} across reloads and refreshes expired results`, async ({ page }) => {
    await page.clock.install();
    let calls = 0;
    let firstDoi;
    await page.route("https://api.crossref.org/works/**", async (route) => {
      calls++;
      firstDoi ??= decodeURIComponent(new URL(route.request().url()).pathname.slice("/works/".length));
      await route.fulfill({ json: { message: { "is-referenced-by-count": count } } });
    });
    await page.goto("/publications/", { waitUntil: "domcontentloaded" });
    const sort = page.locator("#pub-sort");
    await sort.selectOption("crossref-citations");
    await expect.poll(() => calls).toBeGreaterThan(0);
    await expect(page.locator("#pub-badge-status")).toContainText("Citation counts refreshed.");
    await expect(page.locator("#pub-badge-status")).toBeVisible();
    const badge = page.locator(`.publication-entry[data-doi="${firstDoi}"] .citation-badge-crossref .citation-badge-count`);
    await expect(badge).toHaveText(String(count));
    expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("crossref-count:")).length)).toBe(calls);
    const initialCalls = calls;
    await page.reload({ waitUntil: "domcontentloaded" });
    await sort.selectOption("crossref-citations");
    await expect(page.locator("#publications-results .publication-entry").first()).toBeVisible();
    await expect(page.locator("#pub-badge-status")).toHaveText("Showing saved citation counts.");
    await expect(badge).toHaveText(String(count));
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
  await expect(page.locator("#pub-badge-status")).toContainText("Some citation counts could not be retrieved.");
  await expect(page.locator("#pub-badge-status")).toBeVisible();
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
  await expect(page.locator("#pub-badge-status")).toContainText("Some citation counts could not be retrieved.");
  expect(calls).toBe(initialCalls);
  await page.clock.fastForward(60_001);
  await page.locator("#pub-sort").selectOption("newest");
  await expect(page.locator("#pub-badge-status")).toBeHidden();
  await page.locator("#pub-sort").selectOption("crossref-citations");
  await expect.poll(() => calls).toBeGreaterThan(initialCalls);
});

test("Japanese citation sorting displays retrieved counts and distinguishes invalid responses from zero", async ({ page }) => {
  let requests = 0;
  await page.route("https://api.crossref.org/works/**", (route) => {
    requests++;
    return route.fulfill({ json: { message: { "is-referenced-by-count": requests === 1 ? 9999 : "123invalid" } } });
  });
  await page.goto("/ja/publications/", { waitUntil: "domcontentloaded" });
  await page.locator("#pub-sort").selectOption("crossref-citations");
  const status = page.locator("#pub-badge-status");
  await expect(status).toHaveText("取得できなかった被引用数があります。");
  await expect(status).toBeVisible();
  const first = page.locator("#publications-results .publication-entry").first();
  await expect(first).toHaveAttribute("data-crossref-count", "9999");
  await expect(first.locator(".citation-badge-crossref .citation-badge-count")).toHaveText("9999");
  expect(
    await page.evaluate(
      () =>
        Object.keys(localStorage).filter((key) => key.startsWith("crossref-count:") && JSON.parse(localStorage.getItem(key)).count === null).length
    )
  ).toBe(requests - 1);
  await page.locator("#pub-reset-filters").click();
  await expect(status).toBeHidden();
});

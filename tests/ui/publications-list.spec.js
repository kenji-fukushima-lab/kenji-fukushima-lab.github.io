const { test, expect } = require("@playwright/test");

for (const path of ["/publications/", "/ja/publications/"]) {
  test(`mobile publication filters fit their panel and use local labels at ${path}`, async ({ page }) => {
    const japanese = path.startsWith("/ja/");
    const labels = japanese ? ["発表年", "論文の種類", "ラボメンバーの役割"] : ["Year", "Article Type", "Lab Member Role"];
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto(path);
    const filters = page.getByRole("group", { name: japanese ? "論文の検索と絞り込み" : "Publication filters" });
    await expect(filters.getByRole("textbox", { name: japanese ? "論文をキーワードで検索" : "Search publications" })).toBeVisible();
    for (const name of labels) {
      await expect(filters.getByRole("combobox", { name, exact: true })).toBeVisible();
    }
    await expect(filters.getByRole("option", { name: japanese ? "原著論文" : "Original", exact: true })).toBeAttached();
    await expect(page.getByRole("img", { name: japanese ? "発表年別の論文数" : "Publications by year" })).toBeVisible();
    const facets = filters.locator(".publications-controls-facets");
    for (const width of [320, 390, 480]) {
      await page.setViewportSize({ width, height: 740 });
      expect(await facets.evaluate((row) => row.scrollWidth <= row.clientWidth)).toBe(true);
    }
  });

  test(`keyboard users can read and dismiss individual abstracts after sorting at ${path}`, async ({ page }) => {
    const japanese = path.startsWith("/ja/");
    if (japanese) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.route("**/jquery@*/**", (route) => route.abort());
    }
    await page.goto(path);
    await page.locator("#pub-sort").selectOption("dimensions-citations");
    const entries = page.locator("#publications-results .publication-entry").filter({ has: page.locator("button.abstract") });
    const entry = entries.first();
    const toggle = entry.getByRole("button", { name: japanese ? "要旨" : /^abstract$/i });
    const abstract = entry.locator("div.abstract");
    await expect(abstract).toBeHidden();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(toggle).toHaveAttribute("aria-controls", await abstract.getAttribute("id"));
    await toggle.press("Enter");
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(abstract).toBeVisible();
    await expect(entries.nth(1).locator("div.abstract")).toBeHidden();
    await toggle.press("Space");
    await expect(abstract).toBeHidden();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("link", { name: "DOI", exact: true }).first()).toBeVisible();
  });

  test(`keeps result groups and updates highlights when different searches match the same publications at ${path}`, async ({ page }) => {
    await page.goto(path);
    const publications = page.locator("#publications-results .publication-entry");
    await expect.poll(() => publications.count()).toBeGreaterThan(25);
    const queries = await publications.evaluateAll((entries) =>
      [..."abcdefghijklmnopqrstuvwxyz"].filter((letter) => entries.every((entry) => entry.textContent.toLowerCase().includes(letter))).slice(0, 2)
    );
    expect(queries).toHaveLength(2);
    const heading = await page.locator("#publications-results h2.bibliography").first().elementHandle();
    const list = await page.locator("#publications-results ol.bibliography").first().elementHandle();
    const originalOrder = await publications.evaluateAll((entries) => entries.map((entry) => entry.dataset.key));

    for (const query of queries) {
      await page.locator("#bibsearch").fill(query);
      await expect
        .poll(() =>
          page.evaluate((search) => {
            const ranges = [...(CSS.highlights.get("search") || [])];
            return ranges.length > 0 && ranges.every((range) => range.toString().toLowerCase() === search);
          }, query)
        )
        .toBe(true);
      expect(await heading.evaluate((node) => node.isConnected)).toBe(true);
      expect(await list.evaluate((node) => node.isConnected)).toBe(true);
      expect(await publications.evaluateAll((entries) => entries.map((entry) => entry.dataset.key))).toEqual(originalOrder);
    }

    await page.locator("#pub-sort").selectOption("dimensions-citations");
    await expect(page.locator("#publications-results .pub-sorted-heading")).toContainText("Dimensions");
    expect(await heading.evaluate((node) => node.isConnected)).toBe(false);
  });

  test(`year chart keeps the same totals as the filtered publications at ${path}`, async ({ page }) => {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    const chartTotal = () =>
      page.evaluate(() => {
        const chart = window.Chart?.getChart(document.getElementById("pub-chart-year"));
        return chart ? chart.data.datasets.reduce((sum, dataset) => sum + dataset.data.reduce((total, count) => total + count, 0), 0) : -1;
      });
    const publications = page.locator("#publications-results .publication-entry");
    await expect.poll(chartTotal).toBe(await publications.count());
    const allCount = await publications.count();
    const oldestYear = await page.locator("#facet-year option").last().getAttribute("value");
    await page.locator("#facet-year").selectOption(oldestYear);
    await expect.poll(chartTotal).toBe(await publications.count());
    expect(await chartTotal()).toBeLessThan(allCount);
    await page.locator("#pub-reset-filters").click();
    await expect.poll(chartTotal).toBe(allCount);
  });

  test(`keeps year options newest first and filters by year at ${path}`, async ({ page }) => {
    await page.goto(path);
    const publications = page.locator("#publications-results .publication-entry");
    await expect.poll(() => publications.count()).toBeGreaterThan(25);
    const originalCount = await publications.count();
    const years = await page.locator("#facet-year option").evaluateAll((options) => options.map((option) => option.value).filter(Boolean));
    expect(years.length).toBeGreaterThan(1);
    expect(new Set(years).size).toBe(years.length);
    expect(years.every((year, index) => index === 0 || Number(years[index - 1]) > Number(year))).toBe(true);
    const oldestYear = years.at(-1);
    await page.locator("#facet-year").selectOption(oldestYear);
    await expect.poll(() => publications.count()).toBeGreaterThan(0);
    await expect.poll(() => publications.evaluateAll((entries) => [...new Set(entries.map((entry) => entry.dataset.year))])).toEqual([oldestYear]);
    await expect(page.locator("#publications-results h2.bibliography")).toHaveText(oldestYear);
    await page.locator("#pub-reset-filters").click();
    await expect(publications).toHaveCount(originalCount);
  });

  test(`keeps publication search usable with malformed URL fragments at ${path}`, async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${path}#%E0%A4%A`);
    await expect(page.locator("#bibsearch")).toHaveValue("%E0%A4%A");
    await expect(page.locator("#pub-active-count")).toHaveText(/0 \/ \d+$/);
    await page.locator("#pub-reset-filters").click();
    await expect.poll(() => page.locator("#publications-results ol.bibliography > li").count()).toBeGreaterThan(25);
    expect(errors).toEqual([]);
  });

  test(`restores all publications when the URL fragment is cleared at ${path}`, async ({ page }) => {
    await page.goto(`${path}#no-matching-publication-12345`);
    await expect(page.locator("#pub-active-count")).toHaveText(/0 \/ \d+$/);
    await page.evaluate(() => {
      window.location.hash = "";
    });
    await expect(page.locator("#bibsearch")).toHaveValue("");
    await expect.poll(() => page.locator("#publications-results ol.bibliography > li").count()).toBeGreaterThan(25);
    await page.evaluate(() => {
      window.location.hash = encodeURIComponent("plant");
    });
    await expect(page.locator("#bibsearch")).toHaveValue("plant");
    await expect.poll(() => page.locator("#publications-results ol.bibliography > li").count()).toBeGreaterThan(0);
  });

  test(`shows every publication on one page at ${path}`, async ({ page }) => {
    if (path.startsWith("/ja/")) await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);

    const publications = page.locator("#publications-results ol.bibliography > li");
    await expect.poll(() => publications.count()).toBeGreaterThan(25);

    const publicationCount = await publications.count();
    await expect(page.locator("#pub-active-count")).toHaveText(new RegExp(`${publicationCount} / ${publicationCount}$`));
    await expect(page.locator(".publications-pagination")).toHaveCount(0);
    await expect(page.locator(".publication-author-legend")).toContainText(path.startsWith("/ja/") ? "ラボメンバー" : "Lab member");
    const author = page.locator(".publication-entry .author .lab-member-author").first();
    await expect(author).toBeVisible();
    await expect(author).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test.describe("publications without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("shows abstracts and links without inactive controls", async ({ page }) => {
    await page.goto("/ja/publications/");
    const entry = page.locator(".publication-entry").first();
    await expect(entry.locator("div.abstract")).toBeVisible();
    await expect(entry.locator("button.abstract")).toBeHidden();
    await expect(entry.locator(".links a[href]").first()).toBeVisible();
    await expect(page.locator(".publications-controls")).toBeHidden();
    await expect(page.locator(".publications-dashboard")).toBeHidden();
  });
});

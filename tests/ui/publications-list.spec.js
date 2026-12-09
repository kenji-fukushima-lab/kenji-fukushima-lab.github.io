const { test, expect } = require("@playwright/test");

for (const path of ["/publications/", "/ja/publications/"]) {
  test(`marks equal contributions without changing author roles at ${path}`, async ({ page }) => {
    await page.goto(path);
    const entry = page.locator('.publication-entry[data-key="albertSarracenia2025"]');
    await expect(entry.locator(".author")).toContainText("Jonathan Kirshner‡");
    await expect(entry.locator(".author")).toContainText("Christopher Page‡");
    await expect(entry.locator(".author sup")).toHaveText(["*", "‡", "‡"]);
    await expect(entry).toHaveAttribute("data-co-first", "");
    await expect(entry).not.toContainText("Jonathan Kirshner and Christopher Page contributed equally.");
    await expect(page.locator(".publication-author-legend")).toContainText(path.startsWith("/ja/") ? "同等の貢献" : "Equal contribution");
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

  test(`year chart outlines preprints and follows publication filters at ${path}`, async ({ page }) => {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    const legendText = path.startsWith("/ja/") ? "プレプリント" : "Preprint";
    const chartCounts = () =>
      page.evaluate((label) => {
        const chart = window.Chart?.getChart(document.getElementById("pub-chart-year"));
        const legend = chart?.legend.legendItems.find((item) => item.text === label);
        if (!legend) return null;
        const counts = {};
        chart.data.datasets.forEach((dataset, datasetIndex) => {
          const bars = chart.getDatasetMeta(datasetIndex).data;
          dataset.data.forEach((value, yearIndex) => {
            if (!value) return;
            const count = (counts[chart.data.labels[yearIndex]] ??= { total: 0, preprints: 0 });
            count.total += value;
            if (bars[yearIndex].options.borderColor === legend.strokeStyle) count.preprints += value;
          });
        });
        return counts;
      }, legendText);
    const publications = page.locator("#publications-results .publication-entry");
    const publicationCounts = () =>
      publications.evaluateAll((entries) => {
        const counts = {};
        for (const { dataset } of entries) {
          const count = (counts[dataset.year] ??= { total: 0, preprints: 0 });
          count.total += 1;
          if (dataset.articleType === "preprint") count.preprints += 1;
        }
        return counts;
      });

    await expect.poll(() => publications.count()).toBeGreaterThan(25);
    const allCounts = await publicationCounts();
    expect(Object.values(allCounts).some(({ preprints }) => preprints > 0)).toBe(true);
    await expect.poll(chartCounts).toEqual(allCounts);
    const oldestYear = await page.locator("#facet-year option").last().getAttribute("value");
    await page.locator("#facet-year").selectOption(oldestYear);
    await expect.poll(chartCounts).toEqual({ [oldestYear]: allCounts[oldestYear] });
    await page.locator("#pub-reset-filters").click();
    await page.locator("#facet-article-type").selectOption({ label: "Preprint" });
    const preprintCounts = Object.fromEntries(
      Object.entries(allCounts)
        .filter(([, { preprints }]) => preprints > 0)
        .map(([year, { preprints }]) => [year, { total: preprints, preprints }])
    );
    await expect.poll(chartCounts).toEqual(preprintCounts);
    await page.locator("#pub-reset-filters").click();
    await expect.poll(chartCounts).toEqual(allCounts);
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

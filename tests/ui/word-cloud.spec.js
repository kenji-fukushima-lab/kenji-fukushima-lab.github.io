const { test, expect } = require("@playwright/test");

for (const path of ["/research/networks/", "/ja/research/networks/"]) {
  test(`word cloud preserves its layout after resizing and remeasures changed fonts at ${path}`, async ({ page }) => {
    await page.goto(path);
    await page.evaluate(() => document.fonts.ready);
    const chart = page.locator("#publication-word-cloud-chart");
    await chart.scrollIntoViewIfNeeded();
    await expect.poll(() => chart.locator("svg text").count()).toBeGreaterThan(30);
    const shape = () =>
      chart.locator("svg").evaluate((svg) => ({
        viewBox: svg.getAttribute("viewBox"),
        width: svg.viewBox.baseVal.width,
        terms: [...svg.querySelectorAll("text")].map((node) => [
          node.textContent,
          node.getAttribute("x"),
          node.getAttribute("y"),
          node.getAttribute("font-size"),
        ]),
      }));
    const original = await shape();
    const firstTerm = chart.locator("svg text").first();
    await firstTerm.focus();
    const mobileViewport = { width: 390, height: 844 };
    const desktopViewport = { width: 1440, height: 1400 };
    const resizeToMobile = async () => {
      await page.setViewportSize(mobileViewport);
      // Changing the font alone can also change the desktop viewBox.
      await expect.poll(async () => (await shape()).width).toBeLessThanOrEqual(mobileViewport.width);
    };
    expect(original.width).toBeGreaterThan(mobileViewport.width);
    await resizeToMobile();
    const mobile = await shape();
    await expect.poll(() => chart.locator("svg text").count()).toBeGreaterThan(30);
    await expect(firstTerm).toBeFocused();
    await page.setViewportSize(desktopViewport);
    await expect.poll(shape).toEqual(original);
    await expect(firstTerm).toBeFocused();
    await chart.evaluate((node) => {
      node.style.fontFamily = "monospace";
    });
    await resizeToMobile();
    const monospaceMobile = await shape();
    expect(monospaceMobile.terms).not.toEqual(mobile.terms);
    await page.setViewportSize(desktopViewport);
    await expect.poll(async () => (await shape()).width).toBeGreaterThan(mobileViewport.width);
    await expect.poll(async () => (await shape()).terms).not.toEqual(original.terms);
    await chart.evaluate((node) => {
      node.style.removeProperty("font-family");
    });
    await page.setViewportSize(mobileViewport);
    await expect.poll(shape).toEqual(mobile);
    await page.setViewportSize(desktopViewport);
    await expect.poll(shape).toEqual(original);
    await expect(chart.locator("svg")).toHaveAttribute("role", "img");
    await expect(firstTerm).toHaveAttribute("tabindex", "0");
  });
}

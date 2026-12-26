const { test, expect } = require("@playwright/test");

for (const pathname of ["/people/", "/ja/people/"]) {
  test(`profile tooltips stay inside the page as icons wrap at ${pathname}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 840 });
    await page.goto(pathname);
    await page.evaluate(() => document.fonts.ready);
    const links = page.locator(".people-social-link");
    await expect(links.first()).toBeVisible();
    for (const width of [320, 390, 414, 575, 580, 670]) {
      await page.setViewportSize({ width, height: 840 });
      const rightmost = await links.evaluateAll((items) => {
        const edges = items.map((link) => link.getBoundingClientRect().right);
        return edges.indexOf(Math.max(...edges));
      });
      await links.nth(rightmost).hover();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `Horizontal overflow at ${width}px`).toBe(0);
    }
  });
}

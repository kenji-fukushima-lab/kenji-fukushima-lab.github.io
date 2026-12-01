const { test, expect } = require("@playwright/test");

for (const pathname of ["/404.html", "/ja/404.html"]) {
  test(`404 page preserves reading time and offers the localized home link at ${pathname}`, async ({ page }) => {
    await page.goto(pathname);
    await expect(page.locator('meta[http-equiv="refresh"]')).toHaveCount(0);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    const home = page.locator("article a").filter({ hasText: pathname.startsWith("/ja/") ? "日本語トップページ" : "home page" });
    const expectedHome = new URL(pathname.startsWith("/ja/") ? "/ja/" : "/", page.url());
    await expect(home).toHaveAttribute("href", expectedHome.pathname);
    await home.click();
    await expect(page).toHaveURL(expectedHome.href);
  });
}

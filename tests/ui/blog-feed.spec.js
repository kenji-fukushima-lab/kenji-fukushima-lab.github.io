const { test, expect } = require("@playwright/test");

test.use({ javaScriptEnabled: false });

for (const [home, title] of [
  ["/", "Fukushima Lab blog in Japanese (Atom)"],
  ["/ja/", "研究室ブログの更新情報（Atom）"],
]) {
  test(`blog readers can discover the Japanese Atom feed from ${home} and its blog`, async ({ page }) => {
    const discovery = page.locator('head link[rel="alternate"][type="application/atom+xml"]');
    await page.goto(home);
    const icon = page.getByRole("link", { name: title, exact: true });
    await expect(icon).toHaveAttribute("href", "/ja/feed.xml");
    await expect(icon).toHaveAttribute("hreflang", "ja");
    const site = await page.locator('link[rel="canonical"]').getAttribute("href");
    const feed = new URL("/ja/feed.xml", site).href;
    await expect(discovery).toHaveAttribute("href", feed);
    await expect(discovery).toHaveAttribute("title", title);

    await page.goto(`${home}blog/`);
    await expect(discovery).toHaveAttribute("href", feed);
    await expect(discovery).toHaveAttribute("title", title);
    if (home === "/ja/") {
      await page.locator(".post-card .post-title").first().click();
      await expect(discovery).toHaveAttribute("href", feed);
    }
  });
}

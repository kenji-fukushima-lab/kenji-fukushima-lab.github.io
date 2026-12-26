const { test, expect } = require("@playwright/test");

for (const [prefix, label, institute, progress] of [
  ["", "Main navigation", "National Institute of Genetics website", "Reading progress"],
  ["/ja", "メインナビゲーション", "国立遺伝学研究所のウェブサイト", "ページの閲覧位置"],
]) {
  test(`navigation identifies the current page and parent section at ${prefix || "/"}`, async ({ page }) => {
    const nav = page.getByRole("navigation", { name: label });
    await page.goto(`${prefix}/people/`);
    await expect(nav.getByRole("link", { name: institute })).toBeVisible();
    await expect(page.getByRole("progressbar", { name: progress })).toBeAttached();
    await expect(nav.locator("[aria-current]")).toHaveAttribute("href", `${prefix}/people/`);
    await expect(nav.locator("[aria-current]")).toHaveAttribute("aria-current", "page");
    await page.goto(`${prefix}/join/new-members/`);
    await expect(nav.locator("[aria-current]")).toHaveAttribute("href", `${prefix}/join/`);
    await expect(nav.locator("[aria-current]")).toHaveAttribute("aria-current", "location");
  });
}

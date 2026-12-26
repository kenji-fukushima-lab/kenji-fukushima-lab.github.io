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

for (const [prefix, toggleName, searchName, blockJQuery] of [
  ["", "Toggle navigation", "Search this site", false],
  ["/ja", "メニューを開閉", "サイト内検索", true],
]) {
  test(`mobile navigation opens and closes with the keyboard at ${prefix || "/"}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    if (blockJQuery) await page.route("**/jquery@*/**", (route) => route.abort());
    await page.goto(`${prefix}/people/`);
    const toggle = page.getByRole("button", { name: toggleName });
    const menu = page.locator("#navbarNav");
    await toggle.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(menu).toHaveClass(/\bshow\b/);
    await menu.getByRole("link").first().press("Escape");
    await expect(menu).toBeHidden();
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.press("Space");
    await expect(menu).toHaveClass(/\bshow\b/);
    await menu.getByRole("button", { name: searchName }).click();
    await expect(page.locator(".pagefind-ui__search-input")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(toggle).toBeFocused();
    await expect(menu).toBeHidden();
  });
}

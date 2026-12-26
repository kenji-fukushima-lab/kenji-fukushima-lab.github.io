const { test, expect } = require("@playwright/test");

test("mobile search restores focus to the visible navigation toggle", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");

  const navigationToggle = page.getByRole("button", { name: "Toggle navigation" });
  await navigationToggle.click();
  await page.getByRole("button", { name: "Search this site" }).click();
  await expect(page.getByPlaceholder("Search")).toBeFocused();

  await page.getByRole("button", { name: "Close search" }).click();

  await expect(navigationToggle).toBeFocused();
});

test("search retries a failed script download when reopened", async ({ page }) => {
  let attempts = 0;
  await page.route("**/pagefind/pagefind-ui.js", async (route) => {
    attempts += 1;
    if (attempts === 1) await route.abort("failed");
    else await route.continue();
  });
  await page.goto("/ja/");
  expect(attempts).toBe(0);
  await page.locator("#search-toggle").click();
  await expect(page.locator('#pagefind-search [role="alert"]')).toBeVisible();
  await expect(page.locator('#pagefind-search [role="alert"]')).toContainText("検索を読み込めませんでした");
  await page.keyboard.press("Escape");
  await page.locator("#search-toggle").click();
  await expect(page.locator(".pagefind-ui__search-input")).toBeFocused();
  await expect(page.locator('#pagefind-search [role="alert"]')).toHaveCount(0);
  expect(attempts).toBe(2);
});

test("closing search during loading preserves focus and existing inert content", async ({ page }) => {
  const pending = Promise.withResolvers();
  await page.route("**/pagefind/pagefind-ui.js", pending.resolve);
  await page.goto("/");
  const trigger = page.locator("#search-toggle");
  const shell = page.locator("#pagefind-modal-shell");
  await page.evaluate(() => {
    const background = document.createElement("aside");
    background.id = "unavailable";
    background.inert = true;
    document.body.append(background);
  });
  await trigger.click();
  const script = await pending.promise;
  await page.keyboard.press("Escape");
  await script.continue();
  await page.waitForFunction(() => typeof PagefindUI !== "undefined");
  await expect(shell).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page.locator("#unavailable")).toHaveJSProperty("inert", true);
  await expect(shell.locator("input")).toHaveCount(0);

  await trigger.click();
  await expect(shell.locator(".pagefind-ui__search-input")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("the search shortcut leaves the publication request dialog in control", async ({ page }) => {
  await page.goto("/publications/", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Request access", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Request publication access" });
  const cancel = dialog.getByRole("button", { name: "Cancel" });
  await cancel.focus();
  await page.keyboard.press("Control+k");
  await expect(page.locator("#pagefind-modal-shell")).toBeHidden();
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

for (const width of [1440, 390]) {
  test(`search works without the jQuery CDN at width ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route("**/jquery@*/**", (route) => route.abort());
    await page.goto("/");
    await page.keyboard.press("Control+k");
    const input = page.locator(".pagefind-ui__search-input");
    await expect(input).toBeFocused();
    await input.fill("plant");
    await expect(page.locator(".pagefind-ui__result").first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Search this site" })).not.toBeVisible();
    await expect(page.locator(width === 390 ? ".navbar-toggler" : "#search-toggle")).toBeFocused();
  });
}

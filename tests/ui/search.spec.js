const { test, expect } = require("@playwright/test");

for (const [path, query, id] of [
  ["/resources/", "quizzes", "scientific-name-quizzes"],
  ["/ja/resources/", "学名クイズ", "学名クイズ"],
]) {
  test(`a result in the current page closes search and focuses its section at ${path}`, async ({ page }) => {
    if (path.startsWith("/ja/")) await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);
    const heading = page.locator(`h2[id="${id}"]`);
    const fragment = `#${encodeURIComponent(id)}`;
    const result = page.locator(`#pagefind-search a[href="${path}${fragment}"]`);
    await page.keyboard.press("Control+k");
    const input = page.locator(".pagefind-ui__search-input");
    await expect(input).toHaveAccessibleName(path.startsWith("/ja/") ? "サイト内検索" : "Search this site");
    await expect(input).toBeFocused();
    await input.fill(query);
    await expect(result).toBeVisible();
    // Re-selecting the current fragment does not emit a second hashchange.
    for (const action of ["keyboard", "click"]) {
      if (action === "keyboard") await result.press("Enter");
      else await result.click();
      await expect(page.locator("#pagefind-modal-shell")).toBeHidden();
      await expect(page.getByRole("main")).toHaveJSProperty("inert", false);
      await expect(heading).toBeFocused();
      await expect(heading).toBeInViewport({ ratio: 1 });
      expect((await heading.boundingBox()).y).toBeGreaterThanOrEqual((await page.locator("#navbar").boundingBox()).height);
      expect(new URL(page.url()).hash).toBe(fragment);
      await page.keyboard.press("Tab");
      await expect(page.getByRole("main").locator('a[href*="carnivorous-plant-quiz"]').first()).toBeFocused();
      if (action === "keyboard") await page.keyboard.press("Control+k");
    }
  });
}

test("dismissing a mobile search shortcut returns to the focused content link", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/resources/");
  const link = page.locator('#main-content a[href*="carnivorous-plant-quiz"]').first();
  await link.focus();
  await page.keyboard.press("Control+k");
  await expect(page.locator(".pagefind-ui__search-input")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(link).toBeFocused();
});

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

test("search can retry a script that never registered the UI or stopped responding", async ({ page }) => {
  await page.clock.install();
  const pending = Promise.withResolvers();
  let attempts = 0;
  await page.route("**/pagefind/pagefind-ui.js", (route) => {
    attempts += 1;
    if (attempts === 1) return route.fulfill({ contentType: "application/javascript", body: "/* incomplete */" });
    if (attempts === 2) return pending.resolve(route);
    return route.continue();
  });
  await page.goto("/");
  const alert = page.locator('#pagefind-search [role="alert"]');
  const trigger = page.locator("#search-toggle");
  await trigger.click();
  await expect(alert).toContainText("Search could not be loaded");
  await page.keyboard.press("Escape");
  await trigger.click();
  const stalled = await pending.promise;
  await expect(page.locator("#pagefind-search")).toHaveText("Loading search…");
  await page.clock.fastForward(16000);
  await expect(alert).toBeVisible();
  await page.keyboard.press("Escape");
  await stalled.abort();
  await trigger.click();
  await expect(page.locator(".pagefind-ui__search-input")).toBeFocused();
  expect(attempts).toBe(3);
  await expect(page.locator('script[src="/pagefind/pagefind-ui.js"]')).toHaveCount(1);
});

test("search works after stylesheet failure and retries the styles without losing the query", async ({ page }) => {
  let attempts = 0;
  await page.route("**/pagefind/pagefind-ui.css", (route) => (++attempts === 1 ? route.abort() : route.continue()));
  await page.goto("/ja/");
  await page.keyboard.press("Control+k");
  const input = page.locator(".pagefind-ui__search-input");
  await input.fill("学名クイズ");
  await expect(page.locator(".pagefind-ui__result").first()).toBeVisible();
  await page.getByRole("button", { name: "検索を閉じる" }).click();
  await page.keyboard.press("Control+k");
  await expect(input).toHaveValue("学名クイズ");
  await expect.poll(() => attempts).toBe(2);
  await expect.poll(() => page.evaluate(() => Boolean(document.querySelector("link[data-pagefind-stylesheet]")?.sheet))).toBe(true);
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

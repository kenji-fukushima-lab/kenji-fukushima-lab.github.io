const { test, expect } = require("@playwright/test");

for (const [prefix, skipName, topName] of [
  ["", "Skip to main content", "Back to top"],
  ["/ja", "本文へ移動", "ページの先頭へ戻る"],
]) {
  test(`keyboard shortcuts to the content and page top preserve publication searches at ${prefix || "/"}`, async ({ page }) => {
    if (prefix) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ reducedMotion: "reduce" });
    }
    await page.goto(`${prefix}/publications/#plant`);
    const skip = page.getByRole("link", { name: skipName });
    const main = page.getByRole("main");
    const navbar = page.locator("#navbar");
    await expect(page.locator("#back-to-top")).toBeHidden();
    await page.keyboard.press("Tab");
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Enter");
    await expect(main).toBeFocused();
    expect((await main.boundingBox()).y).toBeGreaterThanOrEqual((await navbar.boundingBox()).height);
    await page.keyboard.press("Tab");
    expect(await main.evaluate((node) => node.contains(document.activeElement))).toBe(true);

    await page.evaluate(() => window.scrollTo(0, 500));
    const back = page.getByRole("button", { name: topName });
    await expect(back).toBeVisible();
    await expect(back.locator("svg path")).toBeVisible();
    await back.press(prefix ? "Space" : "Enter");
    await expect(navbar).toBeFocused();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    await expect(page.locator("#back-to-top")).toBeHidden();
    await expect(page.locator("#bibsearch")).toHaveValue("plant");
    await expect(page).toHaveURL(/#plant$/);
  });
}

test.describe("navigation without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  for (const prefix of ["", "/ja"]) {
    test(`mobile links and language switch work without scripts at ${prefix || "/"}`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto(`${prefix}/people/`);
      const nav = page.locator("#navbar");
      await expect(nav.locator("button:visible")).toHaveCount(0);
      await expect(page.locator("#progress")).toBeHidden();
      const access = nav.locator(`a[href="${prefix}/access/"]`);
      await expect(access).toBeInViewport({ ratio: 1 });
      await access.press("Enter");
      await expect(page).toHaveURL(`${prefix}/access/`);
      await nav.locator('[data-analytics-event="language_switch"]').press("Enter");
      await expect(page).toHaveURL(prefix ? "/access/" : "/ja/access/");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      await expect(page.getByRole("main")).toBeFocused();
    });
  }

  test("skip link reaches the main landmark below the fixed header", async ({ page }) => {
    await page.goto("/people/");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    const main = page.getByRole("main");
    await expect(main).toBeFocused();
    expect((await main.boundingBox()).y).toBeGreaterThanOrEqual((await page.locator("#navbar").boundingBox()).height);
  });
});

for (const prefix of ["", "/ja"]) {
  test(`landscape navigation keeps every link and control in view at ${prefix || "/"}`, async ({ page }) => {
    await page.setViewportSize({ width: 667, height: 320 });
    await page.goto(`${prefix}/people/`);
    const menu = page.locator("#navbarNav");
    if (await menu.isHidden()) await page.locator(".navbar-toggler").press("Enter");
    await expect(menu).toBeVisible();
    for (const control of await menu.locator("a, button").all()) {
      await expect(control).toBeInViewport({ ratio: 1 });
    }
    await menu.locator('[data-analytics-event="language_switch"]').press("Enter");
    await expect(page).toHaveURL(prefix ? "/people/" : "/ja/people/");
  });
}

test("reading progress follows the scroll range when the blog is filtered and reset", async ({ page }) => {
  await page.addInitScript(() => {
    window.onload = () => (window.initialLoadHandled = true);
  });
  await page.goto("/ja/blog/");
  const progress = page.locator("#progress");
  const checkRange = () =>
    expect
      .poll(() =>
        progress.evaluate((bar) => {
          const root = document.scrollingElement;
          return bar.max === Math.max(1, root.scrollHeight - root.clientHeight) && bar.value === root.scrollTop;
        })
      )
      .toBe(true);
  await expect(page.locator(".post-card:visible")).toHaveCount(20);
  await checkRange();
  await page.locator("#blogsearch").fill("zzzz-no-matching-post");
  await expect(page.locator(".blog-empty-state")).toBeVisible();
  await checkRange();
  await page.locator("#blog-reset-filters").click();
  await expect(page.locator(".post-card:visible")).toHaveCount(20);
  await page.evaluate(() => window.scrollTo(0, document.scrollingElement.scrollHeight));
  await expect.poll(() => progress.evaluate((bar) => bar.position)).toBe(1);
  expect(await page.evaluate(() => window.initialLoadHandled)).toBe(true);
});

test("mobile navigation and reading progress do not request jQuery or Bootstrap JavaScript", async ({ page }) => {
  const errors = [];
  const dependencies = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route(/\/(jquery|bootstrap\.bundle)\.min\.js(\?|$)/, (route) => {
    dependencies.push(route.request().url());
    return route.abort();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/people/");
  const toggle = page.locator(".navbar-toggler");
  const navbar = page.locator("#navbar");
  const closedHeight = (await navbar.boundingBox()).height;
  await toggle.click();
  await expect(page.locator("#navbarNav")).toBeVisible();
  await page.setViewportSize({ width: 375, height: 740 });
  await expect(page.locator("body")).toHaveCSS("padding-top", `${closedHeight}px`);
  await toggle.click();
  await expect(page.locator("#navbarNav")).toBeHidden();
  await page.evaluate(() => window.scrollTo(0, document.scrollingElement.scrollHeight));
  await expect.poll(() => page.locator("#progress").evaluate((bar) => bar.position)).toBe(1);
  expect(dependencies).toEqual([]);
  expect(errors).toEqual([]);
});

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
    await menu.locator("#light-toggle").press("Tab");
    await expect(menu).toBeHidden();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    const next = page.locator("#main-content :focus");
    await expect(next).toBeInViewport();
    expect((await next.boundingBox()).y).toBeGreaterThanOrEqual((await page.locator("#navbar").boundingBox()).height);
    await toggle.press("Enter");
    await menu.getByRole("button", { name: searchName }).click();
    await expect(page.locator(".pagefind-ui__search-input")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(toggle).toBeFocused();
    await expect(menu).toBeHidden();
  });
}

const { test, expect } = require("@playwright/test");

test("a theme change does not delay resizing the open mobile menu", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/ja/people/");
  await page.locator(".navbar-toggler").press("Enter");
  const menu = page.locator("#navbarNav");
  await expect(menu).toBeVisible();
  await page.locator("#light-toggle").click();
  await page.setViewportSize({ width: 320, height: 210 });
  const bottom = await menu.evaluate((node) => node.getBoundingClientRect().bottom);
  expect(bottom).toBeLessThanOrEqual(210);
});

for (const reducedMotion of ["reduce", "no-preference"]) {
  test(`theme colors respect the motion preference (${reducedMotion})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark", reducedMotion });
    await page.goto("/people/");
    const appearance = await page.evaluate(() => {
      const before = getComputedStyle(document.body).backgroundColor;
      document.getElementById("light-toggle").click();
      return {
        before,
        after: getComputedStyle(document.body).backgroundColor,
        fading: document.body.getAnimations().some((animation) => animation.transitionProperty === "background-color"),
      };
    });
    expect(appearance.fading).toBe(reducedMotion === "no-preference");
    if (reducedMotion === "reduce") expect(appearance.after).not.toBe(appearance.before);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });
}

test("choosing the current system color still saves a fixed preference", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/people/");
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveAttribute("data-theme", "light");
  await expect(page.locator("#light-toggle-system")).toBeVisible();
  await page.locator("#light-toggle").click();
  await expect(page.locator("#light-toggle-light")).toBeVisible();
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/ja/people/");
  await expect(root).toHaveAttribute("data-theme-setting", "light");
  await expect(root).toHaveAttribute("data-theme", "light");
});

test("tables follow the initial and selected theme without jQuery", async ({ page }) => {
  await page.route("**/jquery@*/**", (route) => route.abort());
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/ja/join/");
  const table = page.getByRole("main").getByRole("table");
  await expect(table).toHaveClass(/table-dark/);
  await expect(table).toHaveClass(/table-hover/);
  await page.locator("#light-toggle").click();
  await expect(table).not.toHaveClass(/table-dark/);
  await page.locator("#light-toggle").click();
  await page.goto("/news/");
  const news = page.locator(".news table");
  await expect(news).toHaveClass(/table-dark/);
  await expect(news).not.toHaveClass(/table-hover/);
});

for (const deniedOperation of ["getItem", "setItem"]) {
  test(`theme and search remain usable when storage ${deniedOperation} is denied`, async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript((operation) => {
      if (operation === "getItem") localStorage.setItem("theme", "light");
      const original = Storage.prototype[operation];
      Storage.prototype[operation] = function (key, ...args) {
        if (key === "theme") throw new DOMException("Storage denied", "SecurityError");
        return original.call(this, key, ...args);
      };
    }, deniedOperation);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    if (deniedOperation === "getItem") expect(await page.evaluate(() => localStorage.theme)).toBe("light");
    await page.locator("#light-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.locator("#light-toggle").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.locator("#search-toggle").click();
    await expect(page.locator(".pagefind-ui__search-input")).toBeFocused();
    expect(errors).toEqual([]);
  });
}

const { test, expect } = require("@playwright/test");

function imageSources(page) {
  return page.locator("[data-home-hero] img").evaluateAll((images) => images.map((image) => image.src));
}

async function expectSquareTiles(page, expectedCount) {
  const tiles = page.locator("[data-home-hero] .home-hero-gallery__tile");
  await expect(tiles).toHaveCount(expectedCount);

  const dimensions = await tiles.first().evaluate((tile) => {
    const bounds = tile.getBoundingClientRect();
    return { height: bounds.height, width: bounds.width };
  });

  expect(dimensions.height).toBeGreaterThan(0);
  expect(dimensions.width).toBeGreaterThan(0);
  expect(Math.abs(dimensions.width / dimensions.height - 1)).toBeLessThan(0.02);
}

test.describe("home hero gallery", () => {
  test("shows fourteen random square tiles and replaces one after a pause", async ({ page }) => {
    await page.goto("/ja/");
    await expectSquareTiles(page, 14);

    const before = await imageSources(page);

    await page.waitForFunction(
      (previousSources) => {
        const currentSources = [...document.querySelectorAll("[data-home-hero] img")].map((image) => image.src);
        return (
          currentSources.length === previousSources.length && currentSources.filter((source, index) => source !== previousSources[index]).length === 1
        );
      },
      before,
      { timeout: 10000 }
    );
  });

  test("uses fewer small-source tiles on a phone-sized viewport", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/ja/");
    await expectSquareTiles(page, 6);

    const sources = await imageSources(page);
    expect(sources.every((source) => source.includes("-small.jpg") || source.includes("/publication_preview/"))).toBe(true);
  });
});

test("home hero pauses offscreen and resumes when visible", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 667 });
  await page.clock.install();
  await page.goto("/ja/", { waitUntil: "domcontentloaded" });
  const hero = page.locator("[data-home-hero]");
  await expectSquareTiles(page, 6);

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(hero).not.toBeInViewport();
  const before = await imageSources(page);
  await page.clock.runFor(9500);
  expect(await imageSources(page)).toEqual(before);

  await hero.scrollIntoViewIfNeeded();
  await expect(hero).toBeInViewport();
  await page.clock.runFor(Number(await hero.getAttribute("data-swap-interval")));
  await page.waitForFunction(
    (previousSources) => {
      const images = [...document.querySelectorAll("[data-home-hero] img")];
      return images.some((image, index) => image.src !== previousSources[index]);
    },
    before,
    { timeout: 10000 }
  );
});

test("reduced motion starts with a still gallery and responds to preference changes", async ({ page }) => {
  await page.clock.install();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/ja/");
  const gallery = page.locator("[data-home-hero]");
  const toggle = gallery.getByRole("button");
  const before = await imageSources(page);
  await page.clock.runFor(10000);
  expect(await imageSources(page)).toEqual(before);
  await expect(toggle).toHaveAccessibleName("写真の自動切り替えを再開");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect(toggle).toHaveAccessibleName("写真の自動切り替えを一時停止");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(toggle).toHaveAccessibleName("写真の自動切り替えを再開");
  await toggle.press("Enter");
  await page.clock.runFor(Number(await gallery.getAttribute("data-swap-interval")));
  await expect.poll(() => imageSources(page)).not.toEqual(before);
  await expect(gallery.locator(".is-changing")).toHaveCount(0);
});

test("keyboard pause cancels a fading tile and keeps the selection across resizes", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  await page.goto("/");
  const gallery = page.locator("[data-home-hero]");
  const toggle = gallery.getByRole("button");
  await expect(gallery.getByRole("img")).toHaveAccessibleName(/Study systems/);
  await expect(toggle).toHaveAccessibleName("Pause slideshow");
  const before = await imageSources(page);
  await page.clock.runFor(Number(await gallery.getAttribute("data-initial-delay")));
  await expect(gallery.locator(".is-changing")).toHaveCount(1);
  await toggle.press("Space");
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAccessibleName("Resume slideshow");
  await expect(gallery.locator(".is-changing")).toHaveCount(0);
  await page.clock.runFor(10000);
  expect(await imageSources(page)).toEqual(before);

  await page.setViewportSize({ width: 390, height: 844 });
  await expectSquareTiles(page, 6);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expectSquareTiles(page, 14);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.runFor(10000);
  expect(await imageSources(page)).toEqual(before);
  await expect(toggle).toHaveAccessibleName("Resume slideshow");
  await toggle.press("Enter");
  await page.clock.runFor(Number(await gallery.getAttribute("data-swap-interval")));
  await expect(gallery.locator(".is-changing")).toHaveCount(1);
  await page.clock.runFor(500);
  const after = await imageSources(page);
  expect(after.filter((source, index) => source !== before[index])).toHaveLength(1);
  expect(new Set(after).size).toBe(after.length);
});

test("a slow replacement cannot change the gallery after a pause", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.clock.pauseAt(new Date("2026-01-01T00:01:00Z"));
  await page.goto("/");
  const gallery = page.locator("[data-home-hero]");
  const before = await imageSources(page);
  const requests = [];
  await page.route(/\/assets\/img\/(home-hero|publication_preview)\//, (route) => {
    requests.push(route);
  });
  await page.clock.runFor(Number(await gallery.getAttribute("data-initial-delay")));
  await expect.poll(() => requests.length).toBe(1);
  await page.clock.runFor(Number(await gallery.getAttribute("data-swap-interval")) * 2);
  expect(requests).toHaveLength(1);
  await gallery.getByRole("button").press("Enter");
  const [pending] = requests;
  const finished = page.waitForEvent("requestfinished", (request) => request === pending.request());
  await pending.continue();
  await finished;
  await page.clock.runFor(10000);
  await expect(gallery.locator(".is-changing")).toHaveCount(0);
  expect(await imageSources(page)).toEqual(before);
  expect(requests).toHaveLength(1);
});

test.describe("home gallery without scripts", () => {
  test.use({ javaScriptEnabled: false });

  test("the fallback image fills the gallery without an empty row or inactive control", async ({ page }) => {
    await page.goto("/ja/");
    const gallery = page.locator("[data-home-hero]");
    const image = gallery.getByRole("img");
    await expect(image).toHaveAccessibleName(/研究対象/);
    await expect(image).toHaveAttribute("src", /00_tiles\.jpg$/);
    await expect(gallery.getByRole("button")).toHaveCount(0);
    await expect(gallery).not.toHaveAttribute("aria-busy", "true");
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      expect((await gallery.boundingBox()).height).toBeCloseTo((await image.boundingBox()).height, 0);
    }
  });
});

const { test, expect } = require("@playwright/test");

for (const path of ["/access/", "/ja/access/"]) {
  const japanese = path.startsWith("/ja/");
  const loadLabel = japanese ? "地図を表示" : "Load interactive map";
  const hideLabel = japanese ? "地図を閉じる" : "Hide map";
  const directLabel = japanese ? "Google マップを開く" : "Open Google Maps";
  const mapTitle = japanese ? "国立遺伝学研究所の地図（Google マップ）" : "National Institute of Genetics on Google Maps";

  test(`map loads on request and can be closed and reopened by keyboard at ${path}`, async ({ page }) => {
    const mapRequests = [];
    await page.route("https://www.google.com/maps**", (route) => {
      mapRequests.push(route.request().url());
      return route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>Map</title>" });
    });

    if (japanese) await page.setViewportSize({ width: 320, height: 720 });
    await page.goto(path, { waitUntil: "domcontentloaded" });
    const area = page.locator(".access-map-wrap");
    const toggle = area.getByRole("button");
    const map = area.locator("iframe");
    await expect(toggle).toHaveAccessibleName(loadLabel);
    await expect(toggle).toHaveAccessibleDescription(japanese ? /Google マップ/ : /Google Maps/);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(map).toHaveCount(0);
    expect(mapRequests).toEqual([]);

    await toggle.press("Enter");
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAccessibleName(hideLabel);
    await expect(toggle).toHaveAccessibleDescription("");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(map).toHaveAttribute("title", mapTitle);
    await expect(map).toHaveAttribute("src", /^https:\/\/www\.google\.com\/maps\?/);
    await expect.poll(() => mapRequests.length).toBe(1);
    expect(new URL(mapRequests[0]).searchParams.get("hl")).toBe(japanese ? "ja" : "en");
    await expect(area.getByRole("link", { name: directLabel })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    await toggle.press("Space");
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAccessibleName(loadLabel);
    await expect(toggle).toHaveAccessibleDescription(japanese ? /Google マップ/ : /Google Maps/);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(map).toHaveCount(0);
    await toggle.click();
    await expect(map).toHaveCount(1);
    await expect.poll(() => mapRequests.length).toBe(2);
  });

  test.describe(`map fallback at ${path}`, () => {
    test.use({ javaScriptEnabled: !japanese });
    test("offers directions without an inactive button when scripts are unavailable", async ({ page }) => {
      if (!japanese) await page.route("**/access-map.js*", (route) => route.abort());
      await page.goto(path);
      const area = page.locator(".access-map-wrap");
      await expect(area.getByRole("button")).toHaveCount(0);
      await expect(area.locator("iframe")).toHaveCount(0);
      const direct = area.getByRole("link", { name: directLabel });
      await expect(direct).toBeVisible();
      await expect(direct).toHaveAttribute("href", "https://maps.app.goo.gl/5GbRsZsXAX4KVE55A");
    });
  });
}

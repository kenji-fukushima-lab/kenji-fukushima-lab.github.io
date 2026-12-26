const { test, expect } = require("@playwright/test");

for (const path of ["/outreach/", "/ja/outreach/"]) {
  const japanese = path.startsWith("/ja/");
  const show = japanese ? "動画を表示" : "Show player";
  const hide = japanese ? "動画を閉じる" : "Hide player";

  test(`outreach opens only the chosen player and preserves keyboard focus at ${path}`, async ({ page }) => {
    const requests = [];
    await page.route("https://www.youtube.com/embed/**", (route) => {
      requests.push(route.request().url());
      return route.fulfill({ contentType: "text/html", body: "<title>Video</title>" });
    });
    if (japanese) await page.setViewportSize({ width: 320, height: 720 });
    await page.goto(path);
    const videos = page.locator(".outreach-media");
    const controls = videos.getByRole("button");
    const count = await videos.count();
    expect(count).toBeGreaterThanOrEqual(5);
    expect(count).toBeLessThanOrEqual(7);
    await expect(controls).toHaveCount(count);
    expect(requests).toEqual([]);
    const titles = new Set();
    for (let i = 0; i < count; i++) {
      const toggle = controls.nth(i);
      const link = videos.nth(i).getByRole("link");
      const watch = new URL(await link.getAttribute("href"));
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await toggle.press("Enter");
      await expect(toggle).toBeFocused();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      const frame = videos.locator("iframe");
      await expect(frame).toHaveCount(1);
      const title = await frame.getAttribute("title");
      expect(title).toMatch(japanese ? /[ぁ-んァ-ヶ一-龯]/ : /[a-z]/i);
      titles.add(title);
      await expect(toggle).toHaveAccessibleName(`${hide} ${title}`);
      await expect(link).toHaveAccessibleName(`${title} YouTube`);
      await expect.poll(() => requests.length).toBe(i + 1);
      const embed = new URL(requests[i]);
      expect(embed.pathname).toBe(`/embed/${watch.searchParams.get("v")}`);
      expect(embed.searchParams.get("start")).toBe(i === 0 ? "3883" : null);
      expect((await frame.boundingBox()).width).toBeGreaterThanOrEqual(250);
      expect((await frame.boundingBox()).height).toBeGreaterThanOrEqual(200);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await toggle.press("Space");
      await expect(toggle).toBeFocused();
      await expect(toggle).toHaveAccessibleName(`${show} ${title}`);
      await expect(frame).toHaveCount(0);
    }
    expect(titles.size).toBe(count);
  });

  test.describe(`outreach without scripts at ${path}`, () => {
    test.use({ javaScriptEnabled: false });
    test("offers distinct direct links including the lecture start time", async ({ page }) => {
      await page.route("https://www.youtube.com/embed/**", (route) => route.abort());
      await page.goto(path);
      const videos = page.locator(".outreach-media");
      await expect(videos.getByRole("button")).toHaveCount(0);
      await expect(videos.locator("iframe")).toHaveCount(0);
      const links = videos.getByRole("link", { name: /YouTube/ });
      await expect(links).toHaveCount(await videos.count());
      await expect(links.first()).toHaveAttribute("href", "https://www.youtube.com/watch?v=diSNh5Ym_Dk&t=3883s");
      const ids = await links.evaluateAll((items) => items.map((item) => new URL(item.href).searchParams.get("v")));
      expect(new Set(ids).size).toBe(ids.length);
    });
  });
}

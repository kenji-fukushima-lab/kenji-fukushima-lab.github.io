const { test, expect } = require("@playwright/test");

test("the blog, article and neighboring post links agree on the local publication day", async ({ page }) => {
  await page.goto("/ja/blog/");
  const article = page.locator(".post-card:visible").first();
  const day = await article.getAttribute("data-date");
  const [year, month, date] = day.split("-").map(Number);
  const label = `${year}年${month}月${date}日`;
  await expect(article.locator(".post-meta")).toContainText(label);
  await article.locator(".post-title").click();
  await expect(page.locator('meta[property="article:published_time"]')).toHaveAttribute("content", new RegExp(`^${day}T`));
  await expect(page.locator(".post-meta")).toContainText(label);
  await page.locator(".post-nav-card-previous").click();
  await expect(page.locator(".post-nav-card-next .post-nav-date")).toHaveText(label);
});

test("keeps unchanged blog cards in place and still updates paging, empty results and reset", async ({ page }) => {
  await page.goto("/ja/blog/");
  const cards = page.locator(".post-card:visible .post-title");
  const links = () => cards.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href")));
  await expect(page.locator(".post-card:visible")).toHaveCount(20);
  const firstPage = await links();
  await page.locator("#blogsearch").fill(" ");
  await page.waitForTimeout(250);
  await page.evaluate(() => {
    window.blogCardChanges = 0;
    window.blogCardObserver = new MutationObserver((records) => {
      window.blogCardChanges += records.length;
    });
    window.blogCardObserver.observe(document.querySelector(".post-list"), { subtree: true, attributes: true, childList: true });
  });
  await page.locator("#blogsearch").fill("  ");
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => window.blogCardChanges)).toBe(0);
  await page.evaluate(() => window.blogCardObserver.disconnect());
  expect(await links()).toEqual(firstPage);
  await page.getByRole("button", { name: "ページ 2", exact: true }).click();
  await expect(page.locator("#blog-active-count")).toHaveText(/^表示中 21–40件/);
  expect(await links()).not.toEqual(firstPage);
  await page.locator("#blogsearch").fill("zzzz-no-matching-post");
  await expect(page.locator(".post-card:visible")).toHaveCount(0);
  await expect(page.locator(".blog-empty-state")).toBeVisible();
  await page.locator("#blog-reset-filters").click();
  await expect(page.locator(".post-card:visible")).toHaveCount(20);
  expect(await links()).toEqual(firstPage);
});

test("keeps the blog filters and article cards within narrow screens", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/ja/blog/");
  const filters = page.getByRole("group", { name: "ブログ絞り込み" });
  const author = filters.getByRole("combobox", { name: "投稿者" });
  const year = filters.getByRole("combobox", { name: "年", exact: true });
  const facets = page.locator(".blog-controls-facets");
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 740 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(await facets.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(year).toBeInViewport({ ratio: 1 });
    await expect(author).toBeInViewport({ ratio: 1 });
  }
  await author.selectOption({ index: 1 });
  const selected = await author.locator("option:checked").textContent();
  await expect(page.locator(".post-card:visible .post-meta").first()).toContainText(selected);
  await page.getByRole("button", { name: "絞り込みを解除" }).click();
  await expect(author).toHaveValue("");
});

test("shows the current Japanese blog page range while filtering and paging", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/ja/blog/");

  const count = page.locator("#blog-active-count");
  await expect(count).toHaveText(/^表示中 1–20件 \/ 全\d+件$/);
  await expect(page.locator(".post-card:visible")).toHaveCount(20);

  await page.getByRole("button", { name: "ページ 2", exact: true }).click();
  await expect(count).toHaveText(/^表示中 21–40件 \/ 全\d+件$/);
  await expect(page.locator(".post-card:visible")).toHaveCount(20);
  const firstTitle = page.locator(".post-card:visible .post-title").first();
  await expect(firstTitle).toBeFocused();
  await expect(firstTitle).toBeInViewport({ ratio: 1 });
  expect((await firstTitle.boundingBox()).y).toBeGreaterThanOrEqual((await page.locator(".navbar").boundingBox()).height);

  await page.locator("#blogsearch").fill("ショウジョウバエ");
  await expect(count).toHaveText("表示中 1–1件 / 全1件");
  await expect(page.locator(".post-card:visible")).toHaveCount(1);
  await expect(page.locator(".post-card:visible .post-title")).toContainText("キイロショウジョウバエ");

  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test.describe("blog without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("keeps older articles accessible without inactive filters", async ({ page }) => {
    await page.goto("/ja/blog/");
    await expect(page.locator(".post-card").nth(20).locator(".post-title")).toBeVisible();
    await expect(page.locator(".post-card").last().locator(".post-title")).toBeVisible();
    await expect(page.locator(".blog-controls")).toBeHidden();
  });
});

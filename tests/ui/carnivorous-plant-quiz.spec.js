const AxeBuilder = require("@axe-core/playwright").default;
const { test, expect } = require("@playwright/test");

async function mockQuestions(page, limit = 10) {
  let count = 0;
  await page.route("https://api.inaturalist.org/v1/observations?*", async (route) => {
    count += 1;
    if (count > limit) return route.fulfill({ status: 503, body: "Unavailable" });
    const taxonId = Number(new URL(route.request().url()).searchParams.get("taxon_id").split(",")[0]);
    await route.fulfill({
      json: {
        results: [
          {
            id: count,
            taxon: { id: taxonId, rank: "species", name: `Drosera fixture${count}` },
            photos: [{ url: `https://example.test/quiz-${count}.jpg`, license_code: "cc-by", attribution: "Test photographer" }],
          },
        ],
      },
    });
  });
  await page.route("https://example.test/quiz-*.jpg", (route) => route.fulfill({ path: "assets/img/00_tiles.jpg", contentType: "image/jpeg" }));
}

const pathname = "/ja/carnivorous-plant-quiz/";
test(`quiz moves keyboard focus through questions and results at ${pathname}`, async ({ page }) => {
  await mockQuestions(page);
  await page.goto(pathname);
  await page.locator("[data-cp-start]").click();
  for (let question = 1; question <= 10; question += 1) {
    await expect(page.locator("[data-cp-choices] button").first()).toBeFocused();
    await expect(page.locator("[data-cp-progress]")).toHaveText(`${question} / 10`);
    await page.locator(`[data-choice="Drosera fixture${question}"]`).click();
    await expect(page.locator("[data-cp-next]")).toBeFocused();
    await page.locator("[data-cp-next]").click();
  }
  await expect(page.locator("[data-cp-result-heading]")).toBeFocused();
  await expect(page.locator("[data-cp-result-heading]")).toContainText("100%");
  await expect(page.locator("[data-cp-result-copy]")).toContainText("10");
});

const failurePath = "/carnivorous-plant-quiz/";
test.describe("dark quiz", () => {
  test.use({ colorScheme: "dark" });

  test("correct and incorrect answers provide accessible feedback", async ({ page }) => {
    await mockQuestions(page, 2);
    await page.goto(failurePath);
    await page.locator("[data-cp-start]").click();
    const choices = page.getByRole("group", { name: "Scientific name options" });
    const feedback = page.locator("[data-cp-feedback]");
    await expect(feedback).toHaveRole("status");
    for (const correct of [true, false]) {
      if (correct) {
        await choices.locator('[data-choice="Drosera fixture1"]').click();
      } else {
        await choices.locator('button:not([data-choice="Drosera fixture2"])').first().click();
      }
      await expect(feedback).toContainText(correct ? "Correct" : "Incorrect");
      const results = await new AxeBuilder({ page }).include("[data-cp-stage]").analyze();
      expect(results.violations.map((violation) => ({ id: violation.id, targets: violation.nodes.map((node) => node.target) }))).toEqual([]);
      await page.locator("[data-cp-next]").click();
    }
    await expect(page.getByRole("group", { name: "Share your result on social media" })).toBeVisible();
  });
});

for (const [url, label, error] of [
  [pathname, "写真を再読み込み", "写真を読み込めませんでした"],
  [failurePath, "Retry photo", "photo could not be loaded"],
]) {
  test(`a broken image can be retried without scoring or advancing at ${url}`, async ({ page }) => {
    await mockQuestions(page, 2);
    await page.route("https://example.test/quiz-1.jpg", (route) => route.fulfill({ status: 404 }), { times: 1 });
    await page.goto(url);
    await page.locator("[data-cp-start]").click();
    const retry = page.getByRole("button", { name: label });
    await expect(retry).toBeFocused();
    await expect(page.locator("[data-cp-status]")).toContainText(error);
    await expect(page.locator("[data-cp-choices] button")).toHaveCount(0);
    await expect(page.locator("[data-cp-next]")).toBeHidden();
    await page.keyboard.press("Enter");
    await expect(page.locator("[data-cp-choices] button").first()).toBeFocused();
    await expect(page.locator("[data-cp-progress]")).toHaveText("1 / 10");
    await expect(page.locator("[data-cp-score]")).toHaveText(/ 0$/);
    await page.locator('[data-choice="Drosera fixture1"]').click();
    await expect(page.locator("[data-cp-score]")).toHaveText(/ 1$/);
  });
}

test("delayed photos do not offer blind guesses or take focus from a link", async ({ page }) => {
  await mockQuestions(page, 2);
  const pending = Promise.withResolvers();
  await page.route("https://example.test/quiz-1.jpg", pending.resolve);
  await page.goto(failurePath);
  await page.locator("[data-cp-start]").click();
  const photo = await pending.promise;
  await expect(page.locator("[data-cp-choices] button")).toHaveCount(0);
  const link = page.locator(".cp-quiz-intro a");
  await link.focus();
  await photo.fulfill({ path: "assets/img/00_tiles.jpg", contentType: "image/jpeg" });
  await expect(page.locator("[data-cp-choices] button")).toHaveCount(4);
  await expect(link).toBeFocused();
});

test("a timed-out photo can be reloaded even after background requests fail", async ({ page }) => {
  await page.clock.install();
  await mockQuestions(page, 2);
  const pending = Promise.withResolvers();
  await page.route("https://example.test/quiz-1.jpg", pending.resolve, { times: 1 });
  await page.goto(failurePath);
  const backgroundFailure = page.waitForResponse(
    (response) => response.url().startsWith("https://api.inaturalist.org/") && response.status() === 503
  );
  await page.locator("[data-cp-start]").click();
  const photo = await pending.promise;
  await page.clock.fastForward(16000);
  await backgroundFailure;
  const retry = page.getByRole("button", { name: "Retry photo" });
  await expect(retry).toBeFocused();
  await photo.abort();
  await retry.click();
  await expect(page.locator("[data-cp-status]")).toContainText("Choose the scientific name");
  await expect(page.locator("[data-cp-choices] button")).toHaveCount(4);
});

test("an unresponsive observation service returns keyboard focus to Start", async ({ page }) => {
  await page.clock.install();
  const pending = Promise.withResolvers();
  await page.route("https://api.inaturalist.org/v1/observations?*", pending.resolve);
  await page.goto(failurePath);
  const start = page.locator("[data-cp-start]");
  await start.click();
  const request = await pending.promise;
  await page.clock.fastForward(16000);
  await expect(start).toBeEnabled();
  await expect(start).toBeFocused();
  await expect(page.locator("[data-cp-status]")).toContainText("Could not load photos");
  await request.abort();
});

test(`quiz identifies an incomplete run after observation loading fails at ${failurePath}`, async ({ page }) => {
  await mockQuestions(page, 2);
  await page.goto(failurePath);
  await page.locator("[data-cp-start]").click();
  for (let question = 1; question <= 2; question += 1) {
    await page.locator(`[data-choice="Drosera fixture${question}"]`).click();
    await page.locator("[data-cp-next]").click();
  }
  await expect(page.locator("[data-cp-results]")).toBeVisible();
  await expect(page.locator("[data-cp-status]")).toContainText("stopped");
  await expect(page.locator("[data-cp-result-copy]")).toContainText("2");
  await expect(page.locator("[data-cp-result-heading]")).toHaveText(/100%/);
  await expect(page.locator("[data-cp-status]")).toHaveAttribute("role", "status");
});

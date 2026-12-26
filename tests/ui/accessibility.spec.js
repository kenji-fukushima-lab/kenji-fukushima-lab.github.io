const AxeBuilder = require("@axe-core/playwright").default;
const { test, expect } = require("@playwright/test");

const DEFAULT_PATHS = [
  "/",
  "/publications/",
  "/resources/",
  "/outreach/",
  "/join/",
  "/join/new-members/",
  "/people/",
  "/access/",
  "/research/",
  "/research/networks/",
  "/404.html",
  "/research/3_project/",
  "/carnivorous-plant-quiz/",
  "/blog/",
  "/ja/",
  "/ja/publications/",
  "/ja/resources/",
  "/ja/outreach/",
  "/ja/join/",
  "/ja/join/new-members/",
  "/ja/people/",
  "/ja/access/",
  "/ja/research/",
  "/ja/research/networks/",
  "/ja/404.html",
  "/ja/research/3_project/",
  "/ja/carnivorous-plant-quiz/",
  "/ja/blog/",
  "/ja/requests/",
];

function checkedPaths() {
  if (!process.env.AXE_PATHS) {
    return [...new Set([...DEFAULT_PATHS, ...(process.env.AXE_ADDITIONAL_PATHS || "").split(",").filter(Boolean)])];
  }

  return process.env.AXE_PATHS.split(",")
    .map((path) => path.trim())
    .filter(Boolean)
    .map((path) => new URL(path, "https://example.invalid/").pathname);
}

async function checkAccessibility(page, path, { openPlayer = false } = {}) {
  // Remote badges and embedded players can keep requests open after the page is ready.
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("main")).toBeVisible();
  if (openPlayer) await page.locator(".outreach-media button").first().click();
  await page.evaluate(() => document.fonts.ready);

  const untitledFrames = await page
    .locator("iframe")
    .evaluateAll((frames) =>
      frames.filter((frame) => !(frame.getAttribute("title") ?? "").trim()).map((frame) => frame.getAttribute("src") ?? "<missing src>")
    );
  expect(untitledFrames, `iframe(s) without an accessible title on ${path}`).toEqual([]);

  const results = await new AxeBuilder({ page })
    .options({ rules: { "target-size": { enabled: true }, "label-content-name-mismatch": { enabled: true } } })
    .exclude('iframe[src*="youtube.com/embed/"]')
    .exclude('iframe[src*="youtube-nocookie.com/embed/"]')
    .analyze();
  const summary = results.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    help: violation.help,
    targets: violation.nodes.map((node) => node.target),
  }));

  expect(summary, `accessibility violation(s) on ${path}`).toEqual([]);
}

for (const path of checkedPaths()) {
  test(`has no automated accessibility violations on ${path}`, async ({ page }) => {
    await checkAccessibility(page, path);
  });
}

for (const [path, resource] of [
  ["/", "https://img.shields.io/**"],
  ["/outreach/", "https://www.youtube.com/embed/**"],
]) {
  test(`audits ${path} while third-party requests remain pending`, async ({ page }) => {
    const pendingRequests = [];
    await page.route(resource, (route) => {
      pendingRequests.push(route);
    });

    try {
      await checkAccessibility(page, path, { openPlayer: path === "/outreach/" });
      expect(pendingRequests.length).toBeGreaterThan(0);
    } finally {
      await Promise.all(pendingRequests.map((route) => route.abort()));
    }
  });
}

const extendedPaths = [
  "/",
  "/people/",
  "/ja/people/",
  "/resources/",
  "/access/",
  "/research/",
  "/research/networks/",
  "/ja/research/networks/",
  "/carnivorous-plant-quiz/",
  "/ja/requests/",
  "/join/new-members/",
  "/ja/join/new-members/",
];
const modeCases = [
  ["desktop dark", 1440, "dark", ["/", "/people/", "/resources/", "/research/networks/", "/carnivorous-plant-quiz/", "/ja/requests/"]],
  ["mobile light", 390, "light", ["/", "/ja/people/", "/access/", "/ja/research/networks/", "/join/new-members/", "/ja/join/new-members/"]],
];
for (const [name, width, colorScheme, routinePaths] of modeCases) {
  test.describe(name, () => {
    test.use({ viewport: { width, height: 900 }, colorScheme });
    for (const path of process.env.AXE_PATHS ? checkedPaths() : process.env.AXE_EXTENDED ? extendedPaths : routinePaths) {
      test(`has no automated accessibility violations on ${path}`, async ({ page }) => {
        await checkAccessibility(page, path);
        await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
      });
    }
  });
}

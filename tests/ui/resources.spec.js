const fs = require("fs");
const path = require("path");
const { test, expect } = require("@playwright/test");

const PAPER_GRAPH = "#paper-network-graph";
const COAUTHOR_GRAPH = "#coauthor-network-graph";
const REPOSITORIES = [
  ...fs.readFileSync(path.join(__dirname, "../../_data/repositories.yml"), "utf8").matchAll(/^\s*-\s+["']?([\w.-]+\/[\w.-]+)/gm),
].map(([, name]) => name);
const logoSources = require("../../_data/repository_logos.json");
const stats = require("../../_data/repo_stats.json").repositories;
const requestUrl = "https://github.com/kenji-fukushima-lab/kenji-fukushima-lab.github.io/issues/new?template=4_resource_request.yml";

function scaleFromTransform(transform) {
  if (!transform) {
    return null;
  }

  const match = transform.match(/scale\(([^)]+)\)/);
  return match ? Number(match[1]) : null;
}

async function graphTransform(page, graphSelector) {
  return page.evaluate((selector) => {
    const viewport = document.querySelector(`${selector} svg > g`);
    return viewport ? viewport.getAttribute("transform") : null;
  }, graphSelector);
}

async function waitForGraphLayout(page, graphSelector, previousLayoutVersion = null, timeout = 25_000) {
  await expect(page.locator(`${graphSelector} svg`)).toBeVisible({ timeout });
  await page.waitForFunction(
    ({ selector, previous }) => {
      const graph = document.querySelector(selector);
      const version = graph ? graph.dataset.layoutVersion : null;
      return Boolean(graph && graph.dataset.layoutState === "complete" && version && (previous === null || version !== previous));
    },
    { selector: graphSelector, previous: previousLayoutVersion },
    { timeout }
  );

  return {
    transform: await graphTransform(page, graphSelector),
    version: await page.locator(graphSelector).getAttribute("data-layout-version"),
  };
}

async function graphScale(page, graphSelector) {
  return scaleFromTransform(await graphTransform(page, graphSelector));
}

test.describe("resources and research page smoke tests", () => {
  test("renders research network and organism pages", async ({ page }) => {
    test.setTimeout(75_000);

    await page.goto("/research/networks/");
    await page.locator(COAUTHOR_GRAPH).scrollIntoViewIfNeeded();
    await waitForGraphLayout(page, COAUTHOR_GRAPH);
    await expect(page.locator(`${COAUTHOR_GRAPH} circle`).first()).toBeVisible();
    await page.locator(PAPER_GRAPH).scrollIntoViewIfNeeded();
    await waitForGraphLayout(page, PAPER_GRAPH);
    await expect(page.locator(`${PAPER_GRAPH} circle`).first()).toBeVisible();
    await page.locator("#publication-word-cloud-chart").scrollIntoViewIfNeeded();
    await expect(page.locator(".publication-word-cloud-term").first()).toBeVisible({ timeout: 15_000 });
    await page.goto("/research/3_project/");
    await page.locator("#organism-map-chart").waitFor({ state: "attached" });
    await page.evaluate(() => document.getElementById("organism-map-chart").scrollIntoView({ block: "center" }));
    await expect(page.locator(".organism-paper-row").first()).toBeVisible();
  });

  test("rejects unsafe organism and paper URL schemes", async ({ page }) => {
    await page.route("**/assets/data/organism-map.json?*", async (route) => {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          genera: [
            {
              label: "Cephalotus",
              paper_count: 1,
              wikipedia_url: "javascript:alert('taxonomy')",
              papers: [
                {
                  key: "safe-local-paper",
                  title: "Safe fallback",
                  url: "javascript:alert('paper')",
                  year: 2026,
                },
              ],
            },
          ],
        }),
      });
    });

    await page.goto("/research/3_project/");
    await page.locator("#organism-map-chart").scrollIntoViewIfNeeded();
    await expect(page.locator(".organism-paper-row")).toBeVisible();

    const links = page.locator(".organism-paper-row a");
    expect(await links.evaluateAll((elements) => elements.map((link) => link.href))).not.toContainEqual(expect.stringMatching(/^javascript:/i));
    await expect(page.locator(".organism-paper-link")).toHaveAttribute("href", /\/publications\/#safe-local-paper$/);
  });

  for (const pathname of ["/resources/", "/ja/resources/"]) {
    test(`shows local repository logos and keeps a fallback at ${pathname}`, async ({ page }) => {
      await page.goto(pathname, { waitUntil: "domcontentloaded" });
      await expect(page.locator(`a[href="${requestUrl}"]`)).toBeVisible();
      for (const repo of REPOSITORIES) {
        const title = page.locator(`[data-repo-repository="${repo}"] .repo-compact-title`);
        await expect(title.locator(logoSources[repo] ? "img.repo-logo" : "svg")).toBeVisible();
      }
      const logos = page.locator(".repo-compact-title img.repo-logo");
      await expect(logos).toHaveCount(Object.keys(logoSources).length);
      await logos.evaluateAll((images) =>
        Promise.all(
          images.map((image) => {
            image.loading = "eager";
            return image.decode();
          })
        )
      );
      expect(
        await logos.evaluateAll((images) =>
          images.every((image) => {
            const repo = image.closest("[data-repo-repository]").dataset.repoRepository;
            return (
              new URL(image.src).pathname === `/assets/repository-logos/${repo}.webp` &&
              image.alt === "" &&
              image.naturalWidth === image.naturalHeight &&
              image.width === 56 &&
              image.height === 56
            );
          })
        )
      ).toBe(true);
    });

    test(`renders build-time GitHub statistics without API requests at ${pathname}`, async ({ page }) => {
      const requests = [];
      page.on("request", (request) => {
        if (request.url().startsWith("https://api.github.com/repos/")) requests.push(request.url());
      });
      await page.goto(pathname);
      // The checked-in statistics snapshot may predate newly listed repositories.
      const name = REPOSITORIES.find((repo) => stats[repo]?.pushed_at && stats[repo]?.description);
      const knownRepo = page.locator(`[data-repo-repository="${name}"]`);

      const japanese = pathname.startsWith("/ja/");
      await expect(knownRepo.locator(".repo-compact-title")).toHaveAccessibleName(japanese ? `GitHubで${name}を開く` : `Open ${name} on GitHub`);
      await expect(knownRepo.locator(".repo-compact-stat-label")).toHaveText(
        japanese ? ["スター", "フォーク", "最終プッシュ"] : ["Stars", "Forks", "Last push"]
      );
      await expect(knownRepo.locator(".repo-compact-about")).not.toBeEmpty();
      await expect(knownRepo.locator(".repo-compact-stat-stars .repo-compact-stat-value")).toHaveText(/^\d+$/);
      await expect(knownRepo.locator(".repo-compact-stat-commits .repo-compact-stat-value")).toHaveText(/^\d{4}-\d{2}-\d{2}$/);
      await expect(knownRepo.locator('a[data-analytics-label="repository_commits"]')).toHaveAttribute("href", `https://github.com/${name}/commits`);
      expect(requests).toEqual([]);
    });
  }

  test("paper network keeps isolates visible and avoids over-zooming out after year reset", async ({ page }) => {
    test.setTimeout(60_000);

    await page.goto("/research/networks/#paper-network-graph");
    await page.locator(PAPER_GRAPH).scrollIntoViewIfNeeded();
    const initialLayout = await waitForGraphLayout(page, PAPER_GRAPH);

    await expect(page.locator("#paper-network-hide-isolates")).not.toBeChecked();

    const initialScale = scaleFromTransform(initialLayout.transform);
    expect(initialScale).not.toBeNull();
    expect(initialScale).toBeGreaterThan(0.6);

    await page.evaluate(() => {
      const minInput = document.getElementById("paper-network-year-min");
      const maxInput = document.getElementById("paper-network-year-max");
      minInput.value = "2019";
      minInput.dispatchEvent(new Event("input", { bubbles: true }));
      maxInput.value = "2022";
      maxInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const narrowedLayout = await waitForGraphLayout(page, PAPER_GRAPH, initialLayout.version);

    await page.evaluate(() => {
      const minInput = document.getElementById("paper-network-year-min");
      const maxInput = document.getElementById("paper-network-year-max");
      minInput.value = "2007";
      minInput.dispatchEvent(new Event("input", { bubbles: true }));
      maxInput.value = "2026";
      maxInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await waitForGraphLayout(page, PAPER_GRAPH, narrowedLayout.version);

    const resetScale = await graphScale(page, PAPER_GRAPH);
    expect(resetScale).not.toBeNull();
    expect(resetScale).toBeGreaterThan(0.6);
  });
});

// Cover stacked cards and the first viewport with side-by-side statistics.
for (const [pathname, width] of [
  ["/ja/resources/", 320],
  ["/resources/", 768],
  ["/ja/resources/", 981],
  ["/ja/resources/", 1280],
  ["/resources/", 1440],
]) {
  test(`repository names are alphabetized and descriptions and badges fit ${pathname} at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route("https://api.github.com/**", (route) => route.abort());
    await page.goto(pathname, { waitUntil: "domcontentloaded" });
    await expect(page.locator(".repo-compact-name")).toHaveText(REPOSITORIES.map((name) => name.toLowerCase()).toSorted(), { ignoreCase: true });
    await page.evaluate(() => document.fonts.ready);
    const overflow = await page.evaluate(() => {
      const outside = [
        ...document.querySelectorAll(".repo-logo, .repo-compact-name, .repo-compact-about, .repo-compact-badges, .repo-compact-badges > a"),
      ]
        .filter((element) => {
          const bounds = element.getBoundingClientRect();
          const card = element.closest(".repo-compact").getBoundingClientRect();
          return bounds.left < card.left || bounds.right > card.right || element.scrollWidth > element.clientWidth + 1;
        })
        .map((element) => element.textContent.trim());
      return { outside, page: document.documentElement.scrollWidth > innerWidth };
    });
    expect(overflow).toEqual({ outside: [], page: false });
  });
}

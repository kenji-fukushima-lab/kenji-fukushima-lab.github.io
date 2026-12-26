const { test, expect } = require("@playwright/test");

async function imageDimensions(locator) {
  return locator.evaluate((image) => {
    const bounds = image.getBoundingClientRect();
    return {
      height: bounds.height,
      width: bounds.width,
      objectFit: getComputedStyle(image).objectFit,
    };
  });
}

function expectAspectRatioToMatch(dimensions, expectedRatio, tolerance = 0.02) {
  expect(dimensions.height).toBeGreaterThan(0);
  expect(dimensions.width).toBeGreaterThan(0);
  expect(Math.abs(dimensions.width / dimensions.height - expectedRatio)).toBeLessThan(tolerance);
}

test.describe("responsive image proportions", () => {
  for (const [path, width, deviceScaleFactor] of [
    ["/research/4_project/", 1440, 1],
    ["/ja/research/4_project/", 390, 1],
    ["/research/3_project/", 390, 2],
    ["/ja/research/3_project/", 1440, 2],
  ]) {
    test.describe(`paired photos at ${width}px and ${deviceScaleFactor}x on ${path}`, () => {
      test.use({ viewport: { width, height: 900 }, deviceScaleFactor });

      test("selects a source sized for the photo's column", async ({ page }) => {
        await page.goto(path);
        const photo = page.locator('img[src$="/lab_equipment1.jpg"], img[src$="/nicotiana_benthamiana.jpg"]');
        await photo.scrollIntoViewIfNeeded();
        const { selected, required, widths } = await photo.evaluate(async (image) => {
          await image.decode();
          const candidates = image.srcset.split(",").map((entry) => {
            const [url, descriptor] = entry.trim().split(/\s+/);
            return { url: new URL(url, document.baseURI).href, width: parseInt(descriptor, 10) };
          });
          return {
            selected: candidates.find(({ url }) => url === image.currentSrc)?.width,
            required: image.getBoundingClientRect().width * devicePixelRatio,
            widths: candidates.map(({ width }) => width),
          };
        });
        expect(selected).toBe(widths.find((width) => width >= required) ?? widths.at(-1));
      });
    });
  }

  test("preserves project-card thumbnail aspect ratios", async ({ page }) => {
    await page.goto("/research/");

    const thumbnails = page.locator(".projects .card img");
    expect(await thumbnails.count()).toBeGreaterThan(0);

    const dimensions = await imageDimensions(thumbnails.first());
    expectAspectRatioToMatch(dimensions, 4 / 3);
    expect(dimensions.height).toBeLessThan(300);
  });

  test("preserves side-by-side research image proportions", async ({ page }) => {
    await page.goto("/ja/research/3_project/");

    const arabidopsis = page.getByAltText("Arabidopsis thaliana");
    await arabidopsis.scrollIntoViewIfNeeded();
    const dimensions = await imageDimensions(arabidopsis);

    expectAspectRatioToMatch(dimensions, 4 / 3);
    expect(dimensions.height).toBeLessThan(400);
  });

  test("loads enough pixels for the wide Cephalotus comparison", async ({ page }) => {
    await page.goto("/research/1_project/");
    const comparison = page.locator('img[src$="/cephalotus_heterophylly.jpg"]');
    await comparison.scrollIntoViewIfNeeded();
    const { pixels, width } = await comparison.evaluate(async (image) => {
      await image.decode();
      // An image with srcset reports a density-adjusted naturalWidth.
      const source = new Image();
      source.src = image.currentSrc;
      await source.decode();
      return { pixels: source.naturalWidth, width: image.getBoundingClientRect().width };
    });
    expect(pixels).toBeGreaterThanOrEqual(width);
  });

  test("retains intentional square thumbnail crops", async ({ page }) => {
    await page.goto("/outreach/");

    const thumbnail = page.locator(".feature-thumb-link img");
    const dimensions = await imageDimensions(thumbnail);

    expectAspectRatioToMatch(dimensions, 1);
    expect(dimensions.objectFit).toBe("cover");
  });
});

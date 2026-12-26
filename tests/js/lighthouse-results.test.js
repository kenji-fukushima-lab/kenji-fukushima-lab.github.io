const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const { validateReport } = require("../../.github/scripts/validate-lighthouse-results.cjs");
const assertions = require("../../.lighthouserc.cjs").ci.assert.assertions;
const validator = path.resolve(__dirname, "../../.github/scripts/validate-lighthouse-results.cjs");

function report({ performance = 0.9, lcp = 2500, totalSize = 1000, title = 1 } = {}) {
  return {
    categories: { performance: { score: performance } },
    audits: {
      "largest-contentful-paint": { numericValue: lcp },
      "document-title": { score: title },
      "resource-summary": {
        details: {
          items: [{ resourceType: "total", transferSize: totalSize, requestCount: 10 }],
        },
      },
    },
  };
}

test("accepts Lighthouse reports that satisfy score and budget assertions", () => {
  const result = validateReport(report(), {
    "categories:performance": ["error", { minScore: 0.7 }],
    "largest-contentful-paint": ["error", { maxNumericValue: 6000 }],
    "resource-summary:total:size": ["error", { maxNumericValue: 2000 }],
    "document-title": "error",
  });

  assert.deepEqual(result, { failures: [], warnings: [] });
});

test("separates Lighthouse errors from warnings", () => {
  const result = validateReport(report({ performance: 0.5, title: 0 }), {
    "categories:performance": ["error", { minScore: 0.7 }],
    "document-title": "warn",
    "bf-cache": "off",
  });

  assert.equal(result.failures.length, 1);
  assert.equal(result.warnings.length, 1);
});

test("accepts genuinely inapplicable audits but still rejects missing results", () => {
  const measured = report();
  measured.audits["target-size"] = { score: null, scoreDisplayMode: "notApplicable" };
  assert.deepEqual(validateReport(measured, { "target-size": "error" }).failures, []);
  delete measured.audits["target-size"];
  assert.equal(validateReport(measured, { "target-size": "error" }).failures.length, 1);
});

test("requires LCP in milliseconds and never treats the audit score as elapsed time", () => {
  const id = "largest-contentful-paint";
  for (const audit of [{ score: 0.4 }, { score: 1, numericValue: null }, { scoreDisplayMode: "notApplicable" }]) {
    const measured = { audits: { [id]: audit } };
    assert.deepEqual(validateReport(measured, { [id]: assertions[id] }).failures, [`${id}: result is missing or invalid`]);
  }
});

test("score assertions use the audit score even when a numeric measurement is present", () => {
  const measured = {
    audits: {
      "document-title": { score: 0, numericValue: 1 },
      "color-contrast": { score: 1, numericValue: 42 },
    },
  };
  const result = validateReport(measured, { "document-title": "error", "color-contrast": "error" });
  assert.deepEqual(result.failures, ["document-title: audit score is 0"]);
});

test("the CLI validates a single report immediately and rejects an empty directory", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lighthouse-report-"));
  try {
    assert.notEqual(spawnSync(process.execPath, [validator, directory]).status, 0);
    const file = path.join(directory, "failing.json");
    fs.writeFileSync(file, JSON.stringify(report({ performance: 0 })));
    const result = spawnSync(process.execPath, [validator, file], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /performance.*below/);
    assert.doesNotMatch(result.stderr, /ENOTDIR/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("the CLI retries only an isolated performance score miss and validates the median", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "lighthouse-retry-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const files = [1, 2, 3].map((run) => path.join(directory, `home-${run}.json`));
  const run = (...args) => spawnSync(process.execPath, [validator, ...args], { encoding: "utf8" });
  const write = (index, performance, { lcp = 2500, route = "/", title = 1 } = {}) => {
    const measured = report({ performance, lcp, title });
    measured.requestedUrl = `http://127.0.0.1:4000${route}`;
    for (const id of Object.keys(assertions)) {
      if (id.startsWith("categories:") && id !== "categories:performance") {
        measured.categories[id.split(":")[1]] = { score: 1 };
      } else if (!id.includes(":")) {
        measured.audits[id] ??= { score: 1 };
      }
    }
    for (const resourceType of ["image", "script", "document", "stylesheet", "third-party"]) {
      measured.audits["resource-summary"].details.items.push({ resourceType, transferSize: 100, requestCount: 1 });
    }
    fs.writeFileSync(files[index], JSON.stringify(measured));
  };

  write(0, 0.7);
  assert.equal(run("--retry-performance", files[0]).status, 0);
  write(0, 0.67, { title: 0 });
  assert.equal(run("--retry-performance", files[0]).status, 1);
  write(0, null);
  assert.equal(run("--retry-performance", files[0]).status, 1);
  write(0, 0.67);
  assert.equal(run("--retry-performance", files[0]).status, 2);
  write(1, 0.7);
  write(2, 0.8);
  assert.equal(run("--median-performance", ...files).status, 0);
  write(2, 0.69);
  assert.match(run("--median-performance", ...files).stderr, /ERROR median.*0\.69 is below 0\.7/);
  write(2, 0.8, { lcp: 6100 });
  assert.match(run("--median-performance", ...files).stderr, /home-3\.json.*6100 exceeds 6000/);
  write(2, 0.8, { route: "/people/" });
  assert.match(run("--median-performance", ...files).stderr, /same Lighthouse URL/);
});

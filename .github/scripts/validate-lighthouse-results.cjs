#!/usr/bin/env node

const fs = require("node:fs");
const path = require("node:path");

const config = require("../../.lighthouserc.cjs");
const performanceAssertion = "categories:performance";
const retryPerformanceExitCode = 2;

function assertionParts(assertion) {
  if (typeof assertion === "string") {
    return { level: assertion, options: {} };
  }
  return { level: assertion[0], options: assertion[1] || {} };
}

function resourceValue(report, assertionId) {
  const [, resourceType, property] = assertionId.split(":");
  const items = report.audits?.["resource-summary"]?.details?.items || [];
  const item = items.find((candidate) => candidate.resourceType === resourceType);
  const lighthouseProperty = { size: "transferSize", count: "requestCount" }[property] || property;
  return item?.[lighthouseProperty];
}

function measuredValue(report, assertionId, options) {
  if (assertionId.startsWith("categories:")) {
    return report.categories?.[assertionId.slice("categories:".length)]?.score;
  }
  if (assertionId.startsWith("resource-summary:")) {
    return resourceValue(report, assertionId);
  }
  // An audit can include both a normalized score and a measurement in units
  // such as milliseconds. Neither can substitute for the other.
  const audit = report.audits?.[assertionId];
  const limits = options ?? assertionParts(config.ci.assert.assertions[assertionId] ?? "off").options;
  return limits.maxNumericValue !== undefined ? audit?.numericValue : audit?.score;
}

function validateReport(report, assertions) {
  const failures = [];
  const warnings = [];

  for (const [assertionId, assertion] of Object.entries(assertions)) {
    const { level, options } = assertionParts(assertion);
    if (level === "off") {
      continue;
    }
    if (options.maxNumericValue === undefined && report.audits?.[assertionId]?.scoreDisplayMode === "notApplicable") {
      continue;
    }

    const value = measuredValue(report, assertionId, options);
    let message = null;
    if (!Number.isFinite(value)) {
      message = `${assertionId}: result is missing or invalid`;
    } else if (options.minScore !== undefined && value < options.minScore) {
      message = `${assertionId}: ${value} is below ${options.minScore}`;
    } else if (options.maxNumericValue !== undefined && value > options.maxNumericValue) {
      message = `${assertionId}: ${value} exceeds ${options.maxNumericValue}`;
    } else if (Object.keys(options).length === 0 && value !== 1) {
      message = `${assertionId}: audit score is ${value}`;
    }

    if (message) {
      (level === "warn" ? warnings : failures).push(message);
    }
  }

  return { failures, warnings };
}

function main() {
  const args = process.argv.slice(2);
  const retry = args[0] === "--retry-performance";
  const median = args[0] === "--median-performance";
  const inputs = retry || median ? args.slice(1) : [args[0] || "lighthouse-results-ci"];
  if (retry && inputs.length !== 1) {
    throw new Error("Performance retry requires one report");
  }
  if (median && (inputs.length !== 3 || new Set(inputs.map((input) => path.resolve(input))).size !== 3)) {
    throw new Error("Median validation requires three distinct reports");
  }

  const assertions = config.ci.assert.assertions;
  const files = inputs.flatMap((input) => {
    if (retry || median || fs.statSync(input).isFile()) return [input];
    return fs
      .readdirSync(input)
      .filter((name) => name.endsWith(".json"))
      .sort()
      .map((name) => path.join(input, name));
  });
  if (files.length === 0) {
    throw new Error(`No Lighthouse JSON reports found in ${inputs.join(", ")}`);
  }
  const { [performanceAssertion]: performance, ...otherAssertions } = assertions;
  const scores = [];
  let requestedUrl;

  let failureCount = 0;
  for (const file of files) {
    const report = JSON.parse(fs.readFileSync(file, "utf8"));
    const resultFile = path.basename(file);
    const { failures, warnings } = validateReport(report, median ? otherAssertions : assertions);
    if (median) {
      requestedUrl ??= report.requestedUrl;
      if (!requestedUrl || report.requestedUrl !== requestedUrl) {
        throw new Error("Median validation requires reports for the same Lighthouse URL");
      }
      scores.push(measuredValue(report, performanceAssertion));
    }
    for (const warning of warnings) {
      console.warn(`WARNING ${resultFile}: ${warning}`);
    }
    if (
      retry &&
      Number.isFinite(measuredValue(report, performanceAssertion)) &&
      failures.length === 1 &&
      failures[0].startsWith(`${performanceAssertion}: `)
    ) {
      console.warn(`WARNING ${resultFile}: ${failures[0]}. Collecting two more samples.`);
      process.exitCode = retryPerformanceExitCode;
      return;
    }
    for (const failure of failures) {
      console.error(`ERROR ${resultFile}: ${failure}`);
      failureCount += 1;
    }
  }

  if (median) {
    // A missing score in any report makes the median invalid.
    const score = scores.every(Number.isFinite) ? scores.toSorted((a, b) => a - b)[1] : null;
    const { failures } = validateReport({ categories: { performance: { score } } }, { [performanceAssertion]: performance });
    console.log(`Lighthouse performance samples for ${requestedUrl}: ${scores.join(", ")} (median: ${score})`);
    for (const failure of failures) {
      console.error(`ERROR median: ${failure}`);
      failureCount += 1;
    }
  }

  if (failureCount > 0) {
    console.error(`Lighthouse validation failed with ${failureCount} assertion error(s).`);
    process.exitCode = 1;
    return;
  }
  console.log(`Lighthouse validation passed for ${files.length} report(s).`);
}

if (require.main === module) {
  main();
}

module.exports = { measuredValue, validateReport };

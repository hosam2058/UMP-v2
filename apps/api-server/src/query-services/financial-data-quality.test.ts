import assert from "node:assert/strict";
import test from "node:test";
import { assessFinancialInputQuality } from "./financial-data-quality";
import type { StoredFundamentalFact } from "./stored-sec-query-service";

const fact: StoredFundamentalFact = {
  taxonomy: "us-gaap",
  tag: "Assets",
  unit: "USD",
  value: "0",
  accessionNumber: "0000000001-26-000001",
  form: "10-K",
  filingDate: "2026-02-01",
  reportingStart: null,
  reportingEnd: "2025-12-31",
  fiscalYear: 2025,
  fiscalPeriod: "FY",
  frame: "CY2025Q4I",
  sourceAsOf: new Date("2026-02-01T00:00:00Z"),
  fetchedAt: new Date("2026-02-02T00:00:00Z"),
  source: {
    provider: "sec-edgar",
    name: "SEC",
    baseUrl: "https://data.sec.gov",
  },
};
const requirement = {
  id: "assets",
  taxonomy: "us-gaap",
  tag: "Assets",
  unit: "USD",
  reportingStart: null,
  reportingEnd: "2025-12-31",
  requireProvenance: true,
};

test("quality accepts an exact zero decimal with compatible instant context", () => {
  const result = assessFinancialInputQuality(requirement, [fact]);
  assert.equal(result.status, "suitable");
  assert.deepEqual(result.reasons, []);
  assert.equal(result.observations[0]?.value, "0");
});

test("quality distinguishes missing, malformed, incompatible, incomplete, and ambiguous observations", () => {
  assert.equal(assessFinancialInputQuality(requirement, []).status, "missing");
  assert.equal(
    assessFinancialInputQuality(requirement, [
      { ...fact, value: "not-a-decimal" },
    ]).status,
    "invalid",
  );
  assert.equal(
    assessFinancialInputQuality(requirement, [{ ...fact, unit: "shares" }])
      .status,
    "invalid",
  );
  assert.equal(
    assessFinancialInputQuality(requirement, [
      { ...fact, source: { ...fact.source, provider: "" } },
    ]).status,
    "incomplete",
  );
  const ambiguous = assessFinancialInputQuality(requirement, [
    fact,
    { ...fact, value: "0.0", accessionNumber: "0000000001-26-000002" },
  ]);
  assert.equal(ambiguous.status, "ambiguous");
  assert.deepEqual(ambiguous.reasons, ["AMBIGUOUS_OBSERVATIONS"]);
});

test("quality applies repository decimal syntax and rejects invalid temporal or required provenance metadata", () => {
  assert.equal(
    assessFinancialInputQuality(requirement, [{ ...fact, value: "1.25e+3" }])
      .status,
    "suitable",
  );
  assert.equal(
    assessFinancialInputQuality(requirement, [{ ...fact, value: "+1" }]).status,
    "invalid",
  );
  assert.equal(
    assessFinancialInputQuality(requirement, [
      { ...fact, reportingStart: "2026-01-01", reportingEnd: "2025-12-31" },
    ]).status,
    "invalid",
  );
  const missingAsOf = assessFinancialInputQuality(requirement, [
    { ...fact, sourceAsOf: null },
  ]);
  assert.equal(missingAsOf.status, "incomplete");
  assert.ok(missingAsOf.reasons.includes("MISSING_REQUIRED_PROVENANCE"));
});

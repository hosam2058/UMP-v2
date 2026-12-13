import assert from "node:assert/strict";
import test from "node:test";
import { assessFinancialFreshness } from "./financial-freshness-policy";
import type { StoredFundamentalFact } from "./stored-sec-query-service";

const fact: StoredFundamentalFact = {
  taxonomy: "us-gaap",
  tag: "Assets",
  unit: "USD",
  value: "100",
  accessionNumber: "0000000001-26-000001",
  form: "10-K",
  filingDate: "2026-02-01",
  reportingStart: null,
  reportingEnd: "2025-12-31",
  fiscalYear: 2025,
  fiscalPeriod: "FY",
  frame: null,
  sourceAsOf: new Date("2026-02-02T00:00:00Z"),
  fetchedAt: new Date("2026-02-03T00:00:00Z"),
  source: {
    provider: "sec-edgar",
    name: "SEC",
    baseUrl: "https://data.sec.gov",
  },
};
const evaluation = new Date("2026-02-04T00:00:00Z");

test("freshness remains explicitly unconfigured without a policy", () => {
  assert.equal(
    assessFinancialFreshness(fact, evaluation).status,
    "unconfigured",
  );
});
test("synthetic policy mechanics use explicit timestamps and inclusive boundaries", () => {
  const result = assessFinancialFreshness(fact, evaluation, {
    purpose: "test-only",
    maxRetrievalAgeMs: 24 * 60 * 60 * 1000,
    maxSourceAsOfAgeMs: 24 * 60 * 60 * 1000,
  });
  assert.equal(result.status, "violated");
  assert.deepEqual(result.violated, ["sourceAsOf"]);
  assert.equal(
    assessFinancialFreshness(fact, evaluation, {
      purpose: "test-only",
      maxRetrievalAgeMs: 24 * 60 * 60 * 1000,
    }).status,
    "satisfied",
  );
});
test("freshness reports invalid policy and missing or invalid temporal metadata", () => {
  assert.equal(
    assessFinancialFreshness(fact, evaluation, { purpose: "test-only" }).status,
    "invalid-policy",
  );
  assert.equal(
    assessFinancialFreshness({ ...fact, sourceAsOf: null }, evaluation, {
      purpose: "test-only",
      maxSourceAsOfAgeMs: 1,
    }).status,
    "missing-timestamp",
  );
  assert.equal(
    assessFinancialFreshness({ ...fact, reportingEnd: "bad" }, evaluation, {
      purpose: "test-only",
      maxReportingPeriodAgeMs: 1,
    }).status,
    "invalid-temporal-context",
  );
  assert.equal(
    assessFinancialFreshness(fact, new Date(Number.NaN), {
      purpose: "test-only",
      maxRetrievalAgeMs: 1,
    }).status,
    "invalid-evaluation-time",
  );
  assert.equal(
    assessFinancialFreshness(fact, evaluation, null as never).status,
    "invalid-policy",
  );
  assert.equal(
    assessFinancialFreshness(fact, evaluation, {
      purpose: "test-only",
      maxRetrievalAgeMs: -1,
    } as never).status,
    "invalid-policy",
  );
  assert.equal(
    assessFinancialFreshness(
      { ...fact, fetchedAt: new Date(Number.NaN) },
      evaluation,
      { purpose: "test-only", maxRetrievalAgeMs: 1 },
    ).status,
    "invalid-timestamp",
  );
});

test("freshness only requires timestamps for selected policy dimensions", () => {
  assert.equal(
    assessFinancialFreshness({ ...fact, sourceAsOf: null }, evaluation, {
      purpose: "test-only",
      maxRetrievalAgeMs: 86_400_000,
    }).status,
    "satisfied",
  );
  assert.equal(
    assessFinancialFreshness({ ...fact, sourceAsOf: null }, evaluation, {
      purpose: "test-only",
      maxSourceAsOfAgeMs: 86_400_000,
    }).status,
    "missing-timestamp",
  );
});

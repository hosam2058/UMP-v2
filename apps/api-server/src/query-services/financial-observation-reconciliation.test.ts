import assert from "node:assert/strict";
import test from "node:test";
import {
  compareFinancialObservations,
  reconcileFinancialObservations,
} from "./financial-observation-reconciliation";
import type { StoredFundamentalFact } from "./stored-sec-query-service";

const fact: StoredFundamentalFact = {
  taxonomy: "us-gaap",
  tag: "Assets",
  unit: "USD",
  value: "100.0",
  accessionNumber: "0000000001-26-000001",
  form: "10-K",
  filingDate: "2026-02-01",
  reportingStart: null,
  reportingEnd: "2025-12-31",
  fiscalYear: 2025,
  fiscalPeriod: "FY",
  frame: null,
  sourceAsOf: new Date("2026-02-01T00:00:00Z"),
  fetchedAt: new Date("2026-02-02T00:00:00Z"),
  source: {
    provider: "sec-edgar",
    name: "SEC",
    baseUrl: "https://data.sec.gov",
  },
};

test("reconciliation distinguishes exact, equivalent decimal, and conflicting comparable observations", () => {
  assert.equal(
    compareFinancialObservations(fact, { ...fact }).relation,
    "exact-duplicate",
  );
  assert.equal(
    compareFinancialObservations(fact, {
      ...fact,
      value: "1e2",
      accessionNumber: "0000000001-26-000002",
    }).relation,
    "equivalent-decimal",
  );
  const conflict = compareFinancialObservations(fact, {
    ...fact,
    value: "101",
    accessionNumber: "0000000001-26-000002",
    filingDate: "2026-03-01",
  });
  assert.equal(conflict.relation, "conflicting-value");
  assert.equal(conflict.revisionSignal, "possible-later-filing");
});

test("reconciliation never compares different contexts as conflicts and labels evidence limits", () => {
  assert.equal(
    compareFinancialObservations(fact, { ...fact, unit: "shares" }).relation,
    "non-comparable",
  );
  assert.equal(
    compareFinancialObservations(fact, { ...fact, reportingEnd: "2024-12-31" })
      .relation,
    "non-comparable",
  );
  assert.equal(
    compareFinancialObservations(fact, {
      ...fact,
      form: "10-K/A",
      accessionNumber: "0000000001-26-000002",
    }).revisionSignal,
    "amendment-form-observed",
  );
  assert.equal(
    compareFinancialObservations(fact, {
      ...fact,
      accessionNumber: "",
      filingDate: "invalid",
    }).relation,
    "incomplete-identity",
  );
  assert.equal(
    reconcileFinancialObservations([fact, { ...fact, value: "101" }]).length,
    1,
  );
});

test("reconciliation validates identity before source/form access and includes frame/source-as-of in exact duplicates", () => {
  const incomplete = compareFinancialObservations(
    { ...fact, source: null as never },
    { ...fact, form: null as never },
  );
  assert.equal(incomplete.relation, "incomplete-identity");
  assert.equal(
    compareFinancialObservations(fact, { ...fact, frame: "CY2025Q4I" })
      .relation,
    "equivalent-decimal",
  );
  assert.equal(
    compareFinancialObservations(fact, {
      ...fact,
      sourceAsOf: new Date("2026-02-03T00:00:00Z"),
    }).relation,
    "equivalent-decimal",
  );
});

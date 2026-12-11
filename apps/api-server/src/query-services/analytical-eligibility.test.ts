import assert from "node:assert/strict";
import test from "node:test";
import { AnalyticalEligibilityService } from "./analytical-eligibility";
import type { StoredFundamentalFact } from "./stored-sec-query-service";

const fact: StoredFundamentalFact = {
  taxonomy: "us-gaap",
  tag: "Assets",
  unit: "USD",
  value: "123.4500",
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
function service(
  items: readonly StoredFundamentalFact[],
  status = "available",
) {
  return new AnalyticalEligibilityService({
    getFundamentalFactsByInstrument: async () =>
      status === "available"
        ? { status, items, limit: 100, mapping: { revisionId: "fixture@1" } }
        : { status: "unauthorized-mapping" },
  } as never);
}
const req = {
  analysisId: "fixture-analysis",
  inputs: [
    {
      id: "assets",
      taxonomy: "us-gaap",
      tag: "Assets",
      unit: "USD",
      reportingStart: null,
      reportingEnd: "2025-12-31",
      requireProvenance: true,
    },
  ],
};

test("eligibility composes authorized facts and preserves source observations", async () => {
  const result = await service([fact]).assessByInstrument(
    { symbol: "ACME", exchange: "XNAS" },
    req,
  );
  assert.equal(result.status, "eligible");
  if (result.status === "eligible") {
    assert.equal(result.inputs[0]?.observations[0]?.value, "123.4500");
    assert.equal(result.authorization?.mappingRevisionId, "fixture@1");
  }
});
test("eligibility fails closed for missing facts, bounded results, policy gaps, and denied authority", async () => {
  assert.equal(
    (
      await service([]).assessByInstrument(
        { symbol: "ACME", exchange: "XNAS" },
        req,
      )
    ).status,
    "blocked",
  );
  const bounded = await service(
    Array.from({ length: 100 }, () => fact),
  ).assessByInstrument({ symbol: "ACME", exchange: "XNAS" }, req);
  assert.equal(bounded.status, "blocked");
  if (bounded.status === "blocked" && "inputs" in bounded)
    assert.ok(
      bounded.inputs[0]?.reasons.includes("QUERY_BOUND_MAY_HIDE_OBSERVATIONS"),
    );
  const freshness = await service([fact]).assessByInstrument(
    { symbol: "ACME", exchange: "XNAS" },
    { ...req, inputs: [{ ...req.inputs[0]!, requireFreshnessPolicy: true }] },
  );
  assert.equal(freshness.status, "blocked");
  if (freshness.status === "blocked" && "policyReasons" in freshness)
    assert.deepEqual(freshness.policyReasons, [
      "FRESHNESS_POLICY_NOT_CONFIGURED",
    ]);
  assert.deepEqual(
    await service([], "unauthorized-mapping").assessByInstrument(
      { symbol: "ACME", exchange: "XNAS" },
      req,
    ),
    { status: "blocked", reason: "AUTHORIZATION_OR_IDENTITY_UNAVAILABLE" },
  );
});

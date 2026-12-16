import assert from "node:assert/strict";
import test from "node:test";
import { captureFinancialObservation } from "./financial-observation-history";
import { assessObservationTransition } from "./financial-observation-transition";
import type { StoredFundamentalFact } from "./stored-sec-query-service";

function snapshot(
  id: string,
  options: {
    issuerCik?: string;
    capturedAt?: string;
    fact?: Partial<StoredFundamentalFact>;
  } = {},
) {
  const result = captureFinancialObservation({
    snapshotId: id,
    issuerCik: options.issuerCik ?? "1",
    capturedAt: new Date(
      options.capturedAt ?? (id === "a" ? "2026-02-04" : "2026-02-06"),
    ),
    fact: {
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
      sourceAsOf: null,
      fetchedAt: new Date("2026-02-03"),
      source: {
        provider: "sec-edgar",
        name: "SEC",
        baseUrl: "https://data.sec.gov",
      },
      ...options.fact,
    },
  });

  assert.equal(result.status, "captured");
  return result.snapshot;
}

test("transition recognizes equivalent decimals and retrieval-only repetition", () => {
  const previous = snapshot("a");
  const next = snapshot("b", {
    fact: {
      value: "1e2",
      fetchedAt: new Date("2026-02-05"),
    },
  });

  assert.equal(
    assessObservationTransition(previous, next).kind,
    "repeated-observation",
  );
});

test("transition distinguishes value and source timestamp changes", () => {
  const previous = snapshot("a");

  const cases = [
    [{ value: "95" }, "value-correction-candidate"],
    [{ sourceAsOf: new Date("2026-02-02") }, "source-as-of-change"],
    [
      { value: "95", sourceAsOf: new Date("2026-02-02") },
      "value-and-source-as-of-change",
    ],
  ] as const;

  for (const [fact, expected] of cases) {
    const next = snapshot("b", { fact });
    const result = assessObservationTransition(previous, next);

    assert.equal(result.kind, expected);
    assert.equal(result.authoritative, false);
    assert.equal(previous.value, "100");
  }
});

test("transition isolates issuers and source identities", () => {
  const previous = snapshot("a");

  assert.equal(
    assessObservationTransition(previous, snapshot("b", { issuerCik: "2" }))
      .kind,
    "different-issuer",
  );

  assert.equal(
    assessObservationTransition(
      previous,
      snapshot("b", {
        fact: {
          source: { ...previous.source, name: "Other" },
        },
      }),
    ).kind,
    "different-source",
  );

  assert.equal(
    assessObservationTransition(
      previous,
      snapshot("b", {
        fact: {
          source: {
            ...previous.source,
            baseUrl: "https://other.example",
          },
        },
      }),
    ).kind,
    "source-metadata-conflict",
  );
});

test("transition treats later amendment evidence as non-authoritative", () => {
  const previous = snapshot("a");
  const next = snapshot("b", {
    fact: {
      value: "95",
      accessionNumber: "0000000001-26-000002",
      form: "10-K/A",
      filingDate: "2026-02-05",
      fetchedAt: new Date("2026-02-05"),
    },
  });

  const result = assessObservationTransition(previous, next);

  assert.equal(result.kind, "possible-filing-revision");
  assert.equal(result.revisionSignal, "amendment-form-observed");
  assert.equal(result.authoritative, false);
});

test("transition does not link incompatible contexts or ambiguous filing chronology", () => {
  const previous = snapshot("a");

  const cases: Partial<StoredFundamentalFact>[] = [
    { unit: "EUR" },
    { frame: "CY2025Q4I" },
    { reportingEnd: "2024-12-31" },
    {
      accessionNumber: "0000000001-26-000002",
      form: "10-K/A",
    },
  ];

  for (const fact of cases) {
    assert.equal(
      assessObservationTransition(previous, snapshot("b", { fact })).kind,
      "unlinked-observation",
    );
  }
});

test("transition rejects duplicate IDs and ambiguous capture order and identifies older retrievals", () => {
  const previous = snapshot("a");

  assert.equal(
    assessObservationTransition(previous, snapshot("a")).kind,
    "duplicate-snapshot-id",
  );

  assert.equal(
    assessObservationTransition(
      previous,
      snapshot("b", { capturedAt: "2026-02-04" }),
    ).kind,
    "invalid-sequence",
  );

  assert.equal(
    assessObservationTransition(
      previous,
      snapshot("b", {
        fact: { fetchedAt: new Date("2026-02-02") },
      }),
    ).kind,
    "out-of-order-retrieval",
  );
});

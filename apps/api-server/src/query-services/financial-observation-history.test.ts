import assert from "node:assert/strict";
import test from "node:test";
import {
  captureFinancialObservation,
  type ObservationCaptureInput,
} from "./financial-observation-history";

function fixture(): ObservationCaptureInput {
  return {
    snapshotId: "synthetic-snapshot-1",
    issuerCik: "1",
    capturedAt: new Date("2026-02-04T00:00:00Z"),
    fact: {
      taxonomy: "us-gaap",
      tag: "Assets",
      unit: "USD",
      value: "98765432109876543210.123456789",
      accessionNumber: "0000000001-26-000001",
      form: "10-K",
      filingDate: "2026-02-01",
      reportingStart: null,
      reportingEnd: "2025-12-31",
      fiscalYear: 2025,
      fiscalPeriod: "FY",
      frame: null,
      sourceAsOf: null,
      fetchedAt: new Date("2026-02-03T00:00:00Z"),
      source: {
        provider: "sec-edgar",
        name: "SEC",
        baseUrl: "https://data.sec.gov",
      },
    },
  };
}

function capture(input = fixture()) {
  const result = captureFinancialObservation(input);
  assert.equal(result.status, "captured");
  return result.snapshot;
}

test("history snapshots preserve exact decimals and explicit evidence", () => {
  const input = fixture();
  const snapshot = capture(input);

  assert.equal(snapshot.issuerCik, "0000000001");
  assert.equal(snapshot.value, input.fact.value);
  assert.equal(snapshot.sourceAsOf, null);
  assert.equal(snapshot.fetchedAt, "2026-02-03T00:00:00.000Z");
  assert.equal(snapshot.capturedAt, "2026-02-04T00:00:00.000Z");
  assert.equal(snapshot.reportingStart, null);
  assert.equal(snapshot.canonicalValue, "98765432109876543210123456789e-9");
});

test("history snapshots cannot be altered through original evidence", () => {
  const input = fixture();
  const snapshot = capture(input);

  input.fact.value = "0";
  input.fact.source.name = "changed";
  input.fact.fetchedAt.setUTCFullYear(2030);
  input.capturedAt.setUTCFullYear(2030);

  assert.equal(snapshot.value, "98765432109876543210.123456789");
  assert.equal(snapshot.source.name, "SEC");
  assert.equal(snapshot.fetchedAt, "2026-02-03T00:00:00.000Z");
  assert.equal(snapshot.capturedAt, "2026-02-04T00:00:00.000Z");
  assert.ok(Object.isFrozen(snapshot));
  assert.ok(Object.isFrozen(snapshot.source));
});

test("history identity separates issuers sources and financial contexts", () => {
  const original = capture();

  for (const change of [
    (x: ObservationCaptureInput) => {
      x.issuerCik = "2";
    },
    (x: ObservationCaptureInput) => {
      x.fact.source.name = "Other";
    },
    (x: ObservationCaptureInput) => {
      x.fact.unit = "EUR";
    },
    (x: ObservationCaptureInput) => {
      x.fact.frame = "CY2025Q4I";
    },
    (x: ObservationCaptureInput) => {
      x.fact.form = "10-K/A";
    },
  ]) {
    const input = fixture();
    change(input);
    assert.notEqual(capture(input).identityKey, original.identityKey);
  }
});

test("history preserves separate captures of corrected values", () => {
  const input = fixture();
  input.fact.value = "100";
  const original = capture(input);

  input.snapshotId = "synthetic-snapshot-2";
  input.fact.value = "95";
  input.fact.fetchedAt = new Date("2026-02-05T00:00:00Z");
  input.capturedAt = new Date("2026-02-06T00:00:00Z");

  const correction = capture(input);

  assert.equal(original.identityKey, correction.identityKey);
  assert.notEqual(original.snapshotId, correction.snapshotId);
  assert.equal(original.value, "100");
  assert.equal(correction.value, "95");
});

test("history capture rejects invalid identity decimal dates and provenance", () => {
  const cases = [
    [
      "INVALID_IDENTITY",
      (x: ObservationCaptureInput) => {
        x.issuerCik = "bad";
      },
    ],
    [
      "INVALID_DECIMAL",
      (x: ObservationCaptureInput) => {
        x.fact.value = "NaN";
      },
    ],
    [
      "INVALID_REPORTING_CONTEXT",
      (x: ObservationCaptureInput) => {
        x.fact.reportingEnd = "2025-02-30";
      },
    ],
    [
      "INVALID_PROVENANCE",
      (x: ObservationCaptureInput) => {
        x.fact.fetchedAt = new Date(NaN);
      },
    ],
    [
      "INVALID_PROVENANCE",
      (x: ObservationCaptureInput) => {
        x.fact.source.baseUrl = "http://example.test";
      },
    ],
    [
      "INVALID_CAPTURE_TIME",
      (x: ObservationCaptureInput) => {
        x.capturedAt = new Date(NaN);
      },
    ],
    [
      "INVALID_CAPTURE_TIME",
      (x: ObservationCaptureInput) => {
        x.capturedAt = new Date("2020-01-01");
      },
    ],
  ] as const;

  for (const [reason, change] of cases) {
    const input = fixture();
    change(input);
    assert.deepEqual(captureFinancialObservation(input), {
      status: "invalid-input",
      reason,
    });
  }
});

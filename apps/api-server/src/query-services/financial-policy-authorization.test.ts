import assert from "node:assert/strict";
import test from "node:test";
import {
  assessFinancialPolicyAuthorization,
  type FinancialPolicyRecord,
  type FinancialPolicyReference,
} from "./financial-policy-authorization";

const reference: FinancialPolicyReference = {
  policyId: "synthetic-freshness",
  revision: 1,
  scope: "financial-freshness",
  purpose: "test-only",
  contentSha256: "a".repeat(64),
};

const record: FinancialPolicyRecord = {
  reference,
  review: {
    decision: "approved",
    reviewedBy: "synthetic-reviewer",
    evidenceRef: "synthetic-evidence",
    recordedAt: "2026-02-02T00:00:00.000Z",
    effectiveAt: "2026-02-03T00:00:00.000Z",
  },
  revocation: null,
};

const evaluation = new Date("2026-02-04T00:00:00Z");

test("policy authorization fails closed with an empty registry", () => {
  assert.deepEqual(assessFinancialPolicyAuthorization(reference, evaluation), {
    status: "blocked",
    productionAuthorized: false,
    reason: "POLICY_NOT_FOUND",
  });
});

test("reviewed synthetic policy never grants production authority", () => {
  const result = assessFinancialPolicyAuthorization(reference, evaluation, [
    record,
  ]);
  assert.equal(result.status, "reviewed-test-only");
  assert.equal(result.productionAuthorized, false);
  assert.deepEqual(result.reference, reference);
  assert.equal(result.review.evidenceRef, "synthetic-evidence");

  const productionReference = {
    ...reference,
    purpose: "production" as const,
  };

  assert.deepEqual(
    assessFinancialPolicyAuthorization(productionReference, evaluation, [
      { ...record, reference: productionReference },
    ]),
    {
      status: "blocked",
      productionAuthorized: false,
      reason: "PRODUCTION_AUTHORITY_NOT_CONFIGURED",
    },
  );
});

test("policy matching requires exact scope revision digest and purpose", () => {
  const cases = [
    [{ revision: 2 }, "POLICY_NOT_FOUND"],
    [{ scope: "source-precedence" }, "POLICY_NOT_FOUND"],
    [{ contentSha256: "b".repeat(64) }, "REFERENCE_MISMATCH"],
    [{ purpose: "production" }, "REFERENCE_MISMATCH"],
  ] as const;

  for (const [change, reason] of cases) {
    assert.deepEqual(
      assessFinancialPolicyAuthorization(
        { ...reference, ...change },
        evaluation,
        [record],
      ),
      { status: "blocked", productionAuthorized: false, reason },
    );
  }
});

test("pending and rejected reviews remain blocked", () => {
  assert.deepEqual(
    assessFinancialPolicyAuthorization(reference, evaluation, [
      { ...record, review: null },
    ]),
    {
      status: "blocked",
      productionAuthorized: false,
      reason: "REVIEW_PENDING",
    },
  );

  assert.deepEqual(
    assessFinancialPolicyAuthorization(reference, evaluation, [
      {
        ...record,
        review: { ...record.review!, decision: "rejected" },
      },
    ]),
    {
      status: "blocked",
      productionAuthorized: false,
      reason: "REVIEW_REJECTED",
    },
  );
});

test("policy review requires both recorded and effective timestamps", () => {
  for (const review of [
    {
      ...record.review!,
      recordedAt: "2026-02-05T00:00:00.000Z",
    },
    {
      ...record.review!,
      effectiveAt: "2026-02-05T00:00:00.000Z",
    },
  ]) {
    assert.deepEqual(
      assessFinancialPolicyAuthorization(reference, evaluation, [
        { ...record, review },
      ]),
      {
        status: "blocked",
        productionAuthorized: false,
        reason: "REVIEW_NOT_EFFECTIVE",
      },
    );
  }

  assert.equal(
    assessFinancialPolicyAuthorization(
      reference,
      new Date("2026-02-03T00:00:00Z"),
      [record],
    ).status,
    "reviewed-test-only",
  );
});

test("revocation blocks the reviewed revision when known and effective", () => {
  const revoked: FinancialPolicyRecord = {
    ...record,
    revocation: {
      reviewedBy: "synthetic-revoker",
      evidenceRef: "synthetic-revocation",
      recordedAt: "2026-02-05T00:00:00.000Z",
      effectiveAt: "2026-02-06T00:00:00.000Z",
    },
  };

  assert.equal(
    assessFinancialPolicyAuthorization(reference, evaluation, [revoked]).status,
    "reviewed-test-only",
  );

  assert.deepEqual(
    assessFinancialPolicyAuthorization(
      reference,
      new Date("2026-02-06T00:00:00Z"),
      [revoked],
    ),
    {
      status: "blocked",
      productionAuthorized: false,
      reason: "APPROVAL_REVOKED",
    },
  );
});

test("malformed and ambiguous policy evidence fails closed", () => {
  const cases = [
    [
      { ...reference, contentSha256: "bad" },
      evaluation,
      [record],
      "INVALID_REQUEST",
    ],
    [reference, new Date(NaN), [record], "INVALID_EVALUATION_TIME"],
    [reference, evaluation, [record, record], "AMBIGUOUS_REVISION"],
    [
      reference,
      evaluation,
      [
        {
          ...record,
          review: { ...record.review!, evidenceRef: "" },
        },
      ],
      "INVALID_REGISTRY",
    ],
    [
      reference,
      evaluation,
      [
        {
          ...record,
          revocation: {
            ...record.review!,
            effectiveAt: "2026-01-01T00:00:00.000Z",
          },
        },
      ],
      "INVALID_REGISTRY",
    ],
  ] as const;

  for (const [request, time, registry, reason] of cases) {
    assert.deepEqual(
      assessFinancialPolicyAuthorization(request, time, registry),
      { status: "blocked", productionAuthorized: false, reason },
    );
  }
});

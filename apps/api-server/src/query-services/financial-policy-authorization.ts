export type FinancialPolicyScope =
  "financial-freshness" | "source-precedence" | "restatement-linkage";

export interface FinancialPolicyReference {
  readonly policyId: string;
  readonly revision: number;
  readonly scope: FinancialPolicyScope;
  readonly purpose: "test-only" | "production";
  readonly contentSha256: string;
}

export interface PolicyReviewEvidence {
  readonly reviewedBy: string;
  readonly evidenceRef: string;
  readonly recordedAt: string;
  readonly effectiveAt: string;
}

export interface FinancialPolicyRecord {
  readonly reference: FinancialPolicyReference;
  readonly review:
    | (PolicyReviewEvidence & {
        readonly decision: "approved" | "rejected";
      })
    | null;
  readonly revocation: PolicyReviewEvidence | null;
}

export type FinancialPolicyAssessment =
  | {
      status: "reviewed-test-only";
      productionAuthorized: false;
      reference: FinancialPolicyReference;
      review: PolicyReviewEvidence;
    }
  | {
      status: "blocked";
      productionAuthorized: false;
      reason:
        | "INVALID_REQUEST"
        | "INVALID_EVALUATION_TIME"
        | "INVALID_REGISTRY"
        | "POLICY_NOT_FOUND"
        | "AMBIGUOUS_REVISION"
        | "REFERENCE_MISMATCH"
        | "REVIEW_PENDING"
        | "REVIEW_NOT_EFFECTIVE"
        | "REVIEW_REJECTED"
        | "APPROVAL_REVOKED"
        | "PRODUCTION_AUTHORITY_NOT_CONFIGURED";
    };

function nonBlank(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validReference(ref: FinancialPolicyReference): boolean {
  return (
    !!ref &&
    typeof ref === "object" &&
    nonBlank(ref.policyId) &&
    Number.isSafeInteger(ref.revision) &&
    ref.revision > 0 &&
    (ref.scope === "financial-freshness" ||
      ref.scope === "source-precedence" ||
      ref.scope === "restatement-linkage") &&
    (ref.purpose === "test-only" || ref.purpose === "production") &&
    typeof ref.contentSha256 === "string" &&
    /^[a-f0-9]{64}$/.test(ref.contentSha256)
  );
}

function validTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

function validEvidence(evidence: PolicyReviewEvidence): boolean {
  return (
    !!evidence &&
    typeof evidence === "object" &&
    nonBlank(evidence.reviewedBy) &&
    nonBlank(evidence.evidenceRef) &&
    validTimestamp(evidence.recordedAt) &&
    validTimestamp(evidence.effectiveAt)
  );
}

function validRecord(record: FinancialPolicyRecord): boolean {
  if (!record || !validReference(record.reference)) return false;

  if (record.review === null) return record.revocation === null;

  const review = record.review;

  if (
    !validEvidence(review) ||
    (review.decision !== "approved" && review.decision !== "rejected")
  )
    return false;

  if (record.revocation === null) return true;

  const revoked = record.revocation;

  return (
    review.decision === "approved" &&
    validEvidence(revoked) &&
    Date.parse(revoked.recordedAt) >= Date.parse(review.recordedAt) &&
    Date.parse(revoked.effectiveAt) > Date.parse(review.effectiveAt)
  );
}

function sameRevision(
  left: FinancialPolicyReference,
  right: FinancialPolicyReference,
): boolean {
  return (
    left.policyId === right.policyId &&
    left.scope === right.scope &&
    left.revision === right.revision
  );
}

function effective(evidence: PolicyReviewEvidence, time: number): boolean {
  return (
    Date.parse(evidence.recordedAt) <= time &&
    Date.parse(evidence.effectiveAt) <= time
  );
}

function blocked(
  reason: Extract<FinancialPolicyAssessment, { status: "blocked" }>["reason"],
): FinancialPolicyAssessment {
  return { status: "blocked", productionAuthorized: false, reason };
}

/**
 * Internal review-evidence diagnostic over supplied policy records.
 * The digest is a reference, not proof that artifact bytes were verified.
 * Reviewer identity and evidence authenticity require external review.
 * No caller-supplied record can enable production authorization.
 * No policy execution, persistence, or implicit revision selection occurs.
 */
export function assessFinancialPolicyAuthorization(
  request: FinancialPolicyReference,
  evaluatedAt: Date,
  registry: readonly FinancialPolicyRecord[] = [],
): FinancialPolicyAssessment {
  if (!validReference(request)) return blocked("INVALID_REQUEST");

  if (!(evaluatedAt instanceof Date) || !Number.isFinite(evaluatedAt.getTime()))
    return blocked("INVALID_EVALUATION_TIME");

  if (!Array.isArray(registry) || !registry.every(validRecord))
    return blocked("INVALID_REGISTRY");

  const matches = registry.filter((record) =>
    sameRevision(record.reference, request),
  );

  if (matches.length === 0) return blocked("POLICY_NOT_FOUND");

  if (matches.length !== 1) return blocked("AMBIGUOUS_REVISION");

  const record = matches[0]!;

  if (
    record.reference.contentSha256 !== request.contentSha256 ||
    record.reference.purpose !== request.purpose
  )
    return blocked("REFERENCE_MISMATCH");

  if (record.review === null) return blocked("REVIEW_PENDING");

  const time = evaluatedAt.getTime();

  if (!effective(record.review, time)) return blocked("REVIEW_NOT_EFFECTIVE");

  if (record.review.decision === "rejected") return blocked("REVIEW_REJECTED");

  if (record.revocation && effective(record.revocation, time))
    return blocked("APPROVAL_REVOKED");

  if (request.purpose === "production")
    return blocked("PRODUCTION_AUTHORITY_NOT_CONFIGURED");

  return {
    status: "reviewed-test-only",
    productionAuthorized: false,
    reference: { ...record.reference },
    review: { ...record.review },
  };
}

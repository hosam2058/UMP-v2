import type { StoredFundamentalFact } from "./stored-sec-query-service";

export interface FinancialFreshnessPolicy {
  /** Synthetic/test policy mechanics only; no production policy is configured. */
  purpose: "test-only";
  maxReportingPeriodAgeMs?: number;
  maxFilingAgeMs?: number;
  maxRetrievalAgeMs?: number;
  maxSourceAsOfAgeMs?: number;
}

export type FinancialFreshnessStatus =
  | "unconfigured"
  | "invalid-policy"
  | "invalid-evaluation-time"
  | "invalid-temporal-context"
  | "missing-timestamp"
  | "invalid-timestamp"
  | "satisfied"
  | "violated";

export interface FinancialFreshnessAssessment {
  status: FinancialFreshnessStatus;
  evaluatedAt: Date;
  agesMs: Readonly<{
    reportingPeriod?: number;
    filing?: number;
    retrieval?: number;
    sourceAsOf?: number;
  }>;
  violated: readonly (
    "reportingPeriod" | "filing" | "retrieval" | "sourceAsOf"
  )[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function dateOnly(value: string): Date | undefined {
  if (!DATE.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
    ? date
    : undefined;
}
function validDate(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}
function validAge(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function validPolicy(policy: unknown): policy is FinancialFreshnessPolicy {
  if (!policy || typeof policy !== "object") return false;
  const candidate = policy as Record<string, unknown>;
  const ages = [
    candidate.maxReportingPeriodAgeMs,
    candidate.maxFilingAgeMs,
    candidate.maxRetrievalAgeMs,
    candidate.maxSourceAsOfAgeMs,
  ];
  return (
    candidate.purpose === "test-only" &&
    ages.some((age) => age !== undefined) &&
    ages.every((age) => age === undefined || validAge(age))
  );
}

/** Pure evaluation at an explicit reference timestamp; no default policy exists. */
export function assessFinancialFreshness(
  fact: StoredFundamentalFact,
  evaluatedAt: Date,
  policy?: FinancialFreshnessPolicy,
): FinancialFreshnessAssessment {
  const base = { evaluatedAt, agesMs: {}, violated: [] as const };
  if (policy === undefined) return { ...base, status: "unconfigured" };
  if (!validDate(evaluatedAt))
    return { ...base, status: "invalid-evaluation-time" };
  if (!validPolicy(policy)) return { ...base, status: "invalid-policy" };
  const ages: Record<string, number> = {};
  const addDateOnlyAge = (
    dimension: "reportingPeriod" | "filing",
    value: string,
  ): FinancialFreshnessAssessment | undefined => {
    const date = dateOnly(value);
    if (!date) return { ...base, status: "invalid-temporal-context" };
    ages[dimension] = evaluatedAt.getTime() - date.getTime();
    return undefined;
  };
  if (policy.maxReportingPeriodAgeMs !== undefined) {
    const failure = addDateOnlyAge("reportingPeriod", fact.reportingEnd);
    if (failure) return failure;
  }
  if (policy.maxFilingAgeMs !== undefined) {
    const failure = addDateOnlyAge("filing", fact.filingDate);
    if (failure) return failure;
  }
  if (policy.maxRetrievalAgeMs !== undefined) {
    if (fact.fetchedAt === null || fact.fetchedAt === undefined)
      return { ...base, status: "missing-timestamp" };
    if (!validDate(fact.fetchedAt))
      return { ...base, status: "invalid-timestamp" };
    ages.retrieval = evaluatedAt.getTime() - fact.fetchedAt.getTime();
  }
  if (policy.maxSourceAsOfAgeMs !== undefined) {
    if (fact.sourceAsOf === null || fact.sourceAsOf === undefined)
      return { ...base, status: "missing-timestamp" };
    if (!validDate(fact.sourceAsOf))
      return { ...base, status: "invalid-timestamp" };
    ages.sourceAsOf = evaluatedAt.getTime() - fact.sourceAsOf.getTime();
  }
  if (Object.values(ages).some((age) => age < 0))
    return {
      evaluatedAt,
      agesMs: ages,
      violated: [],
      status: "invalid-temporal-context",
    };
  const violated = [
    policy.maxReportingPeriodAgeMs !== undefined &&
    ages.reportingPeriod! > policy.maxReportingPeriodAgeMs
      ? "reportingPeriod"
      : undefined,
    policy.maxFilingAgeMs !== undefined && ages.filing! > policy.maxFilingAgeMs
      ? "filing"
      : undefined,
    policy.maxRetrievalAgeMs !== undefined &&
    ages.retrieval! > policy.maxRetrievalAgeMs
      ? "retrieval"
      : undefined,
    policy.maxSourceAsOfAgeMs !== undefined &&
    ages.sourceAsOf! > policy.maxSourceAsOfAgeMs
      ? "sourceAsOf"
      : undefined,
  ].filter(
    (
      value,
    ): value is "reportingPeriod" | "filing" | "retrieval" | "sourceAsOf" =>
      value !== undefined,
  );
  return {
    evaluatedAt,
    agesMs: ages,
    violated,
    status: violated.length === 0 ? "satisfied" : "violated",
  };
}

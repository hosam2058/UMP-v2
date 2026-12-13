import type { StoredFundamentalFact } from "./stored-sec-query-service";
import {
  reconcileFinancialObservations,
  type ObservationComparison,
} from "./financial-observation-reconciliation";
import {
  assessFinancialFreshness,
  type FinancialFreshnessAssessment,
  type FinancialFreshnessPolicy,
} from "./financial-freshness-policy";

export type FinancialDataQualityReason =
  | "MISSING_OBSERVATION"
  | "INVALID_DECIMAL_VALUE"
  | "MISSING_REQUIRED_PROVENANCE"
  | "INCOMPATIBLE_UNIT"
  | "INCOMPATIBLE_REPORTING_CONTEXT"
  | "INVALID_REPORTING_CONTEXT"
  | "AMBIGUOUS_OBSERVATIONS"
  | "QUERY_BOUND_MAY_HIDE_OBSERVATIONS";

export interface FinancialInputRequirement {
  id: string;
  taxonomy: string;
  tag: string;
  /** Checked after query: stored fact queries intentionally have no unit filter. */
  unit?: string;
  /** `null` requires an instant fact; a string requires a duration start. */
  reportingStart?: string | null;
  reportingEnd?: string;
  fiscalYear?: number;
  fiscalPeriod?: string;
  /** Require source identity, source-as-of, and retrieval metadata. */
  requireProvenance?: boolean;
  /** Deliberately blocks until a reviewed freshness policy is supplied. */
  requireFreshnessPolicy?: boolean;
}

export interface FinancialInputQuality {
  requirementId: string;
  status: "suitable" | "missing" | "invalid" | "ambiguous" | "incomplete";
  reasons: readonly FinancialDataQualityReason[];
  observations: readonly StoredFundamentalFact[];
  reconciliation: readonly ObservationComparison[];
  freshness?: readonly FinancialFreshnessAssessment[];
}

// Matches the repository's canonical decimal contract, including exponent form.
const DECIMAL = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function validDate(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}

function validFactContext(fact: StoredFundamentalFact): boolean {
  return (
    isCalendarDate(fact.reportingEnd) &&
    (fact.reportingStart === null ||
      (isCalendarDate(fact.reportingStart) &&
        fact.reportingStart <= fact.reportingEnd)) &&
    isCalendarDate(fact.filingDate)
  );
}

function validHttpsUrl(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function hasProvenance(fact: StoredFundamentalFact): boolean {
  const source = fact.source;
  return (
    source !== null &&
    typeof source === "object" &&
    typeof source.provider === "string" &&
    source.provider.trim().length > 0 &&
    typeof source.name === "string" &&
    source.name.trim().length > 0 &&
    (source.baseUrl === null || validHttpsUrl(source.baseUrl)) &&
    validDate(fact.fetchedAt) &&
    validDate(fact.sourceAsOf)
  );
}

function compatible(
  fact: StoredFundamentalFact,
  requirement: FinancialInputRequirement,
): boolean {
  return (
    fact.taxonomy === requirement.taxonomy &&
    fact.tag === requirement.tag &&
    (requirement.unit === undefined || fact.unit === requirement.unit) &&
    (requirement.reportingStart === undefined ||
      fact.reportingStart === requirement.reportingStart) &&
    (requirement.reportingEnd === undefined ||
      fact.reportingEnd === requirement.reportingEnd) &&
    (requirement.fiscalYear === undefined ||
      fact.fiscalYear === requirement.fiscalYear) &&
    (requirement.fiscalPeriod === undefined ||
      fact.fiscalPeriod === requirement.fiscalPeriod)
  );
}

/** Pure assessment that never selects a winner from multiple observations. */
export function assessFinancialInputQuality(
  requirement: FinancialInputRequirement,
  observations: readonly StoredFundamentalFact[],
  options: {
    queryMayBeIncomplete?: boolean;
    freshness?: { policy?: FinancialFreshnessPolicy; evaluatedAt: Date };
  } = {},
): FinancialInputQuality {
  const reasons: FinancialDataQualityReason[] = [];
  if (observations.length === 0) reasons.push("MISSING_OBSERVATION");
  if (options.queryMayBeIncomplete)
    reasons.push("QUERY_BOUND_MAY_HIDE_OBSERVATIONS");
  if (observations.some((fact) => !validFactContext(fact)))
    reasons.push("INVALID_REPORTING_CONTEXT");
  if (observations.some((fact) => !compatible(fact, requirement)))
    reasons.push("INCOMPATIBLE_REPORTING_CONTEXT");
  if (
    requirement.unit !== undefined &&
    observations.some((fact) => fact.unit !== requirement.unit)
  )
    reasons.push("INCOMPATIBLE_UNIT");
  if (observations.some((fact) => !DECIMAL.test(fact.value)))
    reasons.push("INVALID_DECIMAL_VALUE");
  if (
    requirement.requireProvenance &&
    observations.some((fact) => !hasProvenance(fact))
  )
    reasons.push("MISSING_REQUIRED_PROVENANCE");
  // Equivalent decimal spellings remain independent source observations until reviewed reconciliation.
  if (observations.length > 1) reasons.push("AMBIGUOUS_OBSERVATIONS");
  const status = reasons.includes("MISSING_OBSERVATION")
    ? "missing"
    : reasons.includes("AMBIGUOUS_OBSERVATIONS")
      ? "ambiguous"
      : reasons.some((reason) =>
            [
              "INVALID_DECIMAL_VALUE",
              "INCOMPATIBLE_UNIT",
              "INCOMPATIBLE_REPORTING_CONTEXT",
              "INVALID_REPORTING_CONTEXT",
            ].includes(reason),
          )
        ? "invalid"
        : reasons.length > 0
          ? "incomplete"
          : "suitable";
  return {
    requirementId: requirement.id,
    status,
    reasons,
    observations,
    reconciliation: reconcileFinancialObservations(observations),
    ...(options.freshness
      ? {
          freshness: observations.map((fact) =>
            assessFinancialFreshness(
              fact,
              options.freshness!.evaluatedAt,
              options.freshness!.policy,
            ),
          ),
        }
      : {}),
  };
}

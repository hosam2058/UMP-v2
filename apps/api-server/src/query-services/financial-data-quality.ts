import type { StoredFundamentalFact } from "./stored-sec-query-service";

export type FinancialDataQualityReason =
  | "MISSING_OBSERVATION"
  | "INVALID_DECIMAL_VALUE"
  | "MISSING_REQUIRED_PROVENANCE"
  | "INCOMPATIBLE_UNIT"
  | "INCOMPATIBLE_REPORTING_CONTEXT"
  | "AMBIGUOUS_OBSERVATIONS"
  | "QUERY_BOUND_MAY_HIDE_OBSERVATIONS";

export interface FinancialInputRequirement {
  id: string;
  taxonomy: string;
  tag: string;
  unit?: string;
  reportingStart?: string | null;
  reportingEnd?: string;
  fiscalYear?: number;
  fiscalPeriod?: string;
  /** Require source identity and valid retrieval/source-as-of metadata. */
  requireProvenance?: boolean;
  /** Deliberately blocks until a reviewed freshness policy is supplied. */
  requireFreshnessPolicy?: boolean;
}

export interface FinancialInputQuality {
  requirementId: string;
  status: "suitable" | "missing" | "invalid" | "ambiguous" | "incomplete";
  reasons: readonly FinancialDataQualityReason[];
  observations: readonly StoredFundamentalFact[];
}

const DECIMAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;

function validDate(value: Date | null): boolean {
  return value === null || Number.isFinite(value.getTime());
}

function hasProvenance(fact: StoredFundamentalFact): boolean {
  return (
    fact.source.provider.trim().length > 0 &&
    fact.source.name.trim().length > 0 &&
    Number.isFinite(fact.fetchedAt.getTime()) &&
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

/**
 * Pure assessment of one declared input set. It does not select a winner from
 * multiple observations and it preserves every source observation verbatim.
 */
export function assessFinancialInputQuality(
  requirement: FinancialInputRequirement,
  observations: readonly StoredFundamentalFact[],
  options: { queryMayBeIncomplete?: boolean } = {},
): FinancialInputQuality {
  const reasons: FinancialDataQualityReason[] = [];
  if (observations.length === 0) reasons.push("MISSING_OBSERVATION");
  if (options.queryMayBeIncomplete)
    reasons.push("QUERY_BOUND_MAY_HIDE_OBSERVATIONS");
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

  // Even mathematically equal strings are retained as independent source
  // observations: without reviewed reconciliation, no record is authoritative.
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
            ].includes(reason),
          )
        ? "invalid"
        : reasons.length > 0
          ? "incomplete"
          : "suitable";
  return { requirementId: requirement.id, status, reasons, observations };
}

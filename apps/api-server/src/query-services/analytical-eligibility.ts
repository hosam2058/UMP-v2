import type { SupportedInstrumentIdentity } from "../identity/curated-mapping-runtime-authorization";
import {
  assessFinancialInputQuality,
  isCalendarDate,
  type FinancialInputQuality,
  type FinancialInputRequirement,
} from "./financial-data-quality";
import type { StoredSecQueryService } from "./stored-sec-query-service";
import type { FinancialFreshnessPolicy } from "./financial-freshness-policy";

export interface AnalyticalEligibilityRequirement {
  analysisId: string;
  inputs: readonly FinancialInputRequirement[];
}
export interface AnalyticalEligibilityAssessment {
  status: "eligible" | "blocked";
  analysisId: string;
  inputs: readonly FinancialInputQuality[];
  policyReasons: readonly "FRESHNESS_POLICY_NOT_CONFIGURED"[];
  authorization: { mappingRevisionId: string; companyCik: string };
}
type EligibilityFailure =
  | {
      status: "invalid-input";
      reason: "INVALID_ANALYTICAL_REQUIREMENT" | "INVALID_MAPPING_AS_OF";
    }
  | {
      status: "blocked";
      reason:
        | "AUTHORIZATION_OR_IDENTITY_UNAVAILABLE"
        | "AUTHORIZATION_CHANGED_DURING_ASSESSMENT";
    };
function nonBlank(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
function validInput(input: unknown): input is FinancialInputRequirement {
  if (!input || typeof input !== "object") return false;
  const candidate = input as Record<string, unknown>;
  if (
    !nonBlank(candidate.id) ||
    !nonBlank(candidate.taxonomy) ||
    !nonBlank(candidate.tag) ||
    (candidate.unit !== undefined && !nonBlank(candidate.unit))
  )
    return false;
  if (
    candidate.reportingStart !== undefined &&
    candidate.reportingStart !== null &&
    !isCalendarDate(candidate.reportingStart)
  )
    return false;
  if (
    candidate.reportingEnd !== undefined &&
    !isCalendarDate(candidate.reportingEnd)
  )
    return false;
  if (
    typeof candidate.reportingStart === "string" &&
    typeof candidate.reportingEnd === "string" &&
    candidate.reportingStart > candidate.reportingEnd
  )
    return false;
  if (
    candidate.fiscalYear !== undefined &&
    (typeof candidate.fiscalYear !== "number" ||
      !Number.isSafeInteger(candidate.fiscalYear) ||
      candidate.fiscalYear < 0)
  )
    return false;
  if (candidate.fiscalPeriod !== undefined && !nonBlank(candidate.fiscalPeriod))
    return false;
  return (
    (candidate.requireProvenance === undefined ||
      typeof candidate.requireProvenance === "boolean") &&
    (candidate.requireFreshnessPolicy === undefined ||
      typeof candidate.requireFreshnessPolicy === "boolean")
  );
}
function validRequirement(
  value: unknown,
): value is AnalyticalEligibilityRequirement {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  if (
    !nonBlank(candidate.analysisId) ||
    !Array.isArray(candidate.inputs) ||
    candidate.inputs.length === 0
  )
    return false;
  const ids = new Set<string>();
  return candidate.inputs.every((input) => {
    if (!validInput(input) || ids.has(input.id)) return false;
    ids.add(input.id);
    return true;
  });
}

/** Internal gate for future calculation/screening engines; never invokes a provider. */
export class AnalyticalEligibilityService {
  constructor(private readonly queries: StoredSecQueryService) {}
  async assessByInstrument(
    instrument: SupportedInstrumentIdentity,
    requirement: AnalyticalEligibilityRequirement,
    options: {
      mappingAsOf?: Date;
      freshness?: { policy?: FinancialFreshnessPolicy; evaluatedAt: Date };
    } = {},
  ): Promise<AnalyticalEligibilityAssessment | EligibilityFailure> {
    if (!validRequirement(requirement))
      return {
        status: "invalid-input",
        reason: "INVALID_ANALYTICAL_REQUIREMENT",
      };
    if (
      options.mappingAsOf !== undefined &&
      !(
        options.mappingAsOf instanceof Date &&
        Number.isFinite(options.mappingAsOf.getTime())
      )
    )
      return { status: "invalid-input", reason: "INVALID_MAPPING_AS_OF" };
    const inputs: FinancialInputQuality[] = [];
    let authorization:
      AnalyticalEligibilityAssessment["authorization"] | undefined;
    for (const input of requirement.inputs) {
      // The repository cannot filter by unit, so all matching contexts are assessed fail-closed.
      const result = await this.queries.getFundamentalFactsByInstrument(
        instrument,
        {
          taxonomy: input.taxonomy,
          tag: input.tag,
          ...(input.reportingStart === undefined
            ? {}
            : { reportingStart: input.reportingStart }),
          ...(input.reportingEnd === undefined
            ? {}
            : { reportingEnd: input.reportingEnd }),
          ...(input.fiscalYear === undefined
            ? {}
            : { fiscalYear: input.fiscalYear }),
          ...(input.fiscalPeriod === undefined
            ? {}
            : { fiscalPeriod: input.fiscalPeriod }),
          asOf: options.mappingAsOf,
          limit: 100,
        },
      );
      if (result.status !== "available")
        return {
          status: "blocked",
          reason: "AUTHORIZATION_OR_IDENTITY_UNAVAILABLE",
        };
      const current = {
        mappingRevisionId: result.mapping.revisionId,
        companyCik: result.company.cik,
      };
      if (
        authorization &&
        (authorization.mappingRevisionId !== current.mappingRevisionId ||
          authorization.companyCik !== current.companyCik)
      )
        return {
          status: "blocked",
          reason: "AUTHORIZATION_CHANGED_DURING_ASSESSMENT",
        };
      authorization ??= current;
      inputs.push(
        assessFinancialInputQuality(input, result.items, {
          queryMayBeIncomplete: result.items.length === result.limit,
          ...(options.freshness ? { freshness: options.freshness } : {}),
        }),
      );
    }
    const policyReasons = requirement.inputs.some(
      (input) => input.requireFreshnessPolicy,
    )
      ? (["FRESHNESS_POLICY_NOT_CONFIGURED"] as const)
      : ([] as const);
    return {
      status:
        inputs.every((input) => input.status === "suitable") &&
        policyReasons.length === 0
          ? "eligible"
          : "blocked",
      analysisId: requirement.analysisId,
      inputs,
      policyReasons,
      authorization: authorization!,
    };
  }
}

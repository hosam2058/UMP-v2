import type { SupportedInstrumentIdentity } from "../identity/curated-mapping-runtime-authorization";
import {
  assessFinancialInputQuality,
  type FinancialInputQuality,
  type FinancialInputRequirement,
} from "./financial-data-quality";
import type { StoredSecQueryService } from "./stored-sec-query-service";

export interface AnalyticalEligibilityRequirement {
  analysisId: string;
  inputs: readonly FinancialInputRequirement[];
}

export interface AnalyticalEligibilityAssessment {
  status: "eligible" | "blocked";
  analysisId: string;
  inputs: readonly FinancialInputQuality[];
  policyReasons: readonly "FRESHNESS_POLICY_NOT_CONFIGURED"[];
  authorization?: { mappingRevisionId: string };
}

/** Internal gate for future calculation/screening engines; never invokes a provider. */
export class AnalyticalEligibilityService {
  constructor(private readonly queries: StoredSecQueryService) {}

  async assessByInstrument(
    instrument: SupportedInstrumentIdentity,
    requirement: AnalyticalEligibilityRequirement,
    options: { asOf?: Date } = {},
  ): Promise<
    | AnalyticalEligibilityAssessment
    | { status: "invalid-input"; reason: "INVALID_ANALYTICAL_REQUIREMENT" }
    | { status: "blocked"; reason: "AUTHORIZATION_OR_IDENTITY_UNAVAILABLE" }
  > {
    if (
      !requirement ||
      !requirement.analysisId.trim() ||
      requirement.inputs.length === 0 ||
      requirement.inputs.some(
        (input) =>
          !input.id.trim() || !input.taxonomy.trim() || !input.tag.trim(),
      )
    )
      return {
        status: "invalid-input",
        reason: "INVALID_ANALYTICAL_REQUIREMENT",
      };

    const inputs: FinancialInputQuality[] = [];
    let mappingRevisionId: string | undefined;
    for (const input of requirement.inputs) {
      const result = await this.queries.getFundamentalFactsByInstrument(
        instrument,
        {
          taxonomy: input.taxonomy,
          tag: input.tag,
          ...(input.unit === undefined ? {} : {}),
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
          asOf: options.asOf,
          limit: 100,
        },
      );
      if (result.status !== "available")
        return {
          status: "blocked",
          reason: "AUTHORIZATION_OR_IDENTITY_UNAVAILABLE",
        };
      mappingRevisionId ??= result.mapping.revisionId;
      inputs.push(
        assessFinancialInputQuality(input, result.items, {
          queryMayBeIncomplete: result.items.length === result.limit,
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
      authorization: { mappingRevisionId: mappingRevisionId! },
    };
  }
}

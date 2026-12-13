import { canonicalDecimal } from "@ump/db";
import type { StoredFundamentalFact } from "./stored-sec-query-service";

export type ObservationRelation =
  | "exact-duplicate"
  | "equivalent-decimal"
  | "conflicting-value"
  | "non-comparable"
  | "incomplete-identity"
  | "invalid-decimal";

export interface ObservationComparison {
  left: StoredFundamentalFact;
  right: StoredFundamentalFact;
  relation: ObservationRelation;
  comparableContext: boolean;
  sameSource: boolean;
  sameFiling: boolean;
  revisionSignal:
    | "none"
    | "amendment-form-observed"
    | "possible-later-filing"
    | "insufficient-revision-metadata";
}

function nonBlank(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function completeIdentity(fact: StoredFundamentalFact): boolean {
  return (
    nonBlank(fact.taxonomy) &&
    nonBlank(fact.tag) &&
    nonBlank(fact.unit) &&
    nonBlank(fact.accessionNumber) &&
    nonBlank(fact.form) &&
    (fact.frame === null || nonBlank(fact.frame)) &&
    isCalendarDate(fact.filingDate) &&
    isCalendarDate(fact.reportingEnd) &&
    (fact.reportingStart === null ||
      (isCalendarDate(fact.reportingStart) &&
        fact.reportingStart <= fact.reportingEnd)) &&
    fact.source !== null &&
    typeof fact.source === "object" &&
    nonBlank(fact.source.provider) &&
    nonBlank(fact.source.name)
  );
}

function comparableContext(
  left: StoredFundamentalFact,
  right: StoredFundamentalFact,
): boolean {
  return (
    left.taxonomy === right.taxonomy &&
    left.tag === right.tag &&
    left.unit === right.unit &&
    left.reportingStart === right.reportingStart &&
    left.reportingEnd === right.reportingEnd &&
    left.fiscalYear === right.fiscalYear &&
    left.fiscalPeriod === right.fiscalPeriod
  );
}

function sameSource(
  left: StoredFundamentalFact,
  right: StoredFundamentalFact,
): boolean {
  return (
    left.source.provider === right.source.provider &&
    left.source.name === right.source.name &&
    left.source.baseUrl === right.source.baseUrl
  );
}

function sameFiling(
  left: StoredFundamentalFact,
  right: StoredFundamentalFact,
): boolean {
  return (
    left.accessionNumber === right.accessionNumber &&
    left.form === right.form &&
    left.filingDate === right.filingDate
  );
}

function sameSourceAsOf(
  left: StoredFundamentalFact,
  right: StoredFundamentalFact,
): boolean {
  return (
    left.sourceAsOf === right.sourceAsOf ||
    (left.sourceAsOf instanceof Date &&
      right.sourceAsOf instanceof Date &&
      left.sourceAsOf.getTime() === right.sourceAsOf.getTime())
  );
}

function revisionSignal(
  left: StoredFundamentalFact,
  right: StoredFundamentalFact,
  contextMatches: boolean,
): ObservationComparison["revisionSignal"] {
  if (!contextMatches) return "none";
  if (left.form.endsWith("/A") || right.form.endsWith("/A"))
    return "amendment-form-observed";
  if (
    !nonBlank(left.accessionNumber) ||
    !nonBlank(right.accessionNumber) ||
    !isCalendarDate(left.filingDate) ||
    !isCalendarDate(right.filingDate)
  )
    return "insufficient-revision-metadata";
  if (
    left.accessionNumber !== right.accessionNumber &&
    left.filingDate !== right.filingDate
  )
    return "possible-later-filing";
  return "none";
}

/**
 * Compares two persisted observations without source precedence or an
 * authoritative selection. Filing signals are descriptive, never supersession.
 */
export function compareFinancialObservations(
  left: StoredFundamentalFact,
  right: StoredFundamentalFact,
): ObservationComparison {
  const contextMatches = comparableContext(left, right);
  // Do not dereference source/form fields until their observation identities
  // are complete. Stored data is normally typed, but diagnostics must tolerate
  // corrupted/incomplete rows without turning an audit into an exception.
  if (!completeIdentity(left) || !completeIdentity(right))
    return {
      left,
      right,
      relation: "incomplete-identity",
      comparableContext: contextMatches,
      sameSource: false,
      sameFiling: false,
      revisionSignal: contextMatches
        ? "insufficient-revision-metadata"
        : "none",
    };
  const sourceMatches = sameSource(left, right);
  const filingMatches = sameFiling(left, right);
  const base = {
    left,
    right,
    comparableContext: contextMatches,
    sameSource: sourceMatches,
    sameFiling: filingMatches,
    revisionSignal: revisionSignal(left, right, contextMatches),
  };
  if (!contextMatches) return { ...base, relation: "non-comparable" };
  const leftDecimal = canonicalDecimal(left.value);
  const rightDecimal = canonicalDecimal(right.value);
  if (leftDecimal === null || rightDecimal === null)
    return { ...base, relation: "invalid-decimal" };
  if (
    left.value === right.value &&
    sourceMatches &&
    filingMatches &&
    left.frame === right.frame &&
    sameSourceAsOf(left, right)
  )
    return { ...base, relation: "exact-duplicate" };
  return {
    ...base,
    relation:
      leftDecimal === rightDecimal ? "equivalent-decimal" : "conflicting-value",
  };
}

export function reconcileFinancialObservations(
  observations: readonly StoredFundamentalFact[],
): readonly ObservationComparison[] {
  const comparisons: ObservationComparison[] = [];
  for (let left = 0; left < observations.length; left += 1)
    for (let right = left + 1; right < observations.length; right += 1)
      comparisons.push(
        compareFinancialObservations(observations[left]!, observations[right]!),
      );
  return comparisons;
}

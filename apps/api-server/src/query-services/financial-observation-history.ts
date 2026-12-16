import { canonicalDecimal, normalizeSecCik } from "@ump/db";
import type { StoredFundamentalFact } from "./stored-sec-query-service";

export type FinancialObservationSnapshot = Readonly<
  Omit<StoredFundamentalFact, "source" | "sourceAsOf" | "fetchedAt"> & {
    snapshotId: string;
    issuerCik: string;
    identityKey: string;
    canonicalValue: string;
    capturedAt: string;
    fetchedAt: string;
    sourceAsOf: string | null;
    source: Readonly<StoredFundamentalFact["source"]>;
  }
>;

export interface ObservationCaptureInput {
  snapshotId: string;
  issuerCik: string;
  capturedAt: Date;
  fact: StoredFundamentalFact;
}

export type ObservationCaptureResult =
  | { status: "captured"; snapshot: FinancialObservationSnapshot }
  | {
      status: "invalid-input";
      reason:
        | "INVALID_IDENTITY"
        | "INVALID_DECIMAL"
        | "INVALID_REPORTING_CONTEXT"
        | "INVALID_PROVENANCE"
        | "INVALID_CAPTURE_TIME";
    };

function nonBlank(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validDate(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}

function calendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return validDate(date) && date.toISOString().slice(0, 10) === value;
}

function validSourceUrl(value: unknown): boolean {
  if (value === null) return true;
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

/**
 * Creates an immutable snapshot of supplied evidence.
 * Capture time is not proof of historical market availability.
 * The logical identity is not a persisted database identifier.
 * No storage, source selection, or authorization is performed here.
 */
export function captureFinancialObservation(
  input: ObservationCaptureInput,
): ObservationCaptureResult {
  if (
    !input ||
    !nonBlank(input.snapshotId) ||
    !nonBlank(input.issuerCik) ||
    !input.fact ||
    typeof input.fact !== "object"
  )
    return { status: "invalid-input", reason: "INVALID_IDENTITY" };

  let issuerCik: string;
  try {
    issuerCik = normalizeSecCik(input.issuerCik);
  } catch {
    return { status: "invalid-input", reason: "INVALID_IDENTITY" };
  }

  const fact = input.fact;

  if (
    !nonBlank(fact.taxonomy) ||
    !nonBlank(fact.tag) ||
    !nonBlank(fact.unit) ||
    !nonBlank(fact.accessionNumber) ||
    !nonBlank(fact.form) ||
    (fact.frame !== null && !nonBlank(fact.frame))
  )
    return { status: "invalid-input", reason: "INVALID_IDENTITY" };

  const canonicalValue =
    typeof fact.value === "string" ? canonicalDecimal(fact.value) : null;

  if (canonicalValue === null)
    return { status: "invalid-input", reason: "INVALID_DECIMAL" };

  if (
    !calendarDate(fact.filingDate) ||
    !calendarDate(fact.reportingEnd) ||
    (fact.reportingStart !== null &&
      (!calendarDate(fact.reportingStart) ||
        fact.reportingStart > fact.reportingEnd)) ||
    (fact.fiscalYear !== null &&
      (!Number.isSafeInteger(fact.fiscalYear) || fact.fiscalYear < 0)) ||
    (fact.fiscalPeriod !== null && !nonBlank(fact.fiscalPeriod))
  )
    return { status: "invalid-input", reason: "INVALID_REPORTING_CONTEXT" };

  if (
    !fact.source ||
    !nonBlank(fact.source.provider) ||
    !nonBlank(fact.source.name) ||
    !validSourceUrl(fact.source.baseUrl) ||
    !validDate(fact.fetchedAt) ||
    (fact.sourceAsOf !== null && !validDate(fact.sourceAsOf))
  )
    return { status: "invalid-input", reason: "INVALID_PROVENANCE" };

  if (
    !validDate(input.capturedAt) ||
    input.capturedAt.getTime() < fact.fetchedAt.getTime()
  )
    return { status: "invalid-input", reason: "INVALID_CAPTURE_TIME" };

  const source = Object.freeze({
    provider: fact.source.provider,
    name: fact.source.name,
    baseUrl: fact.source.baseUrl,
  });

  const identityKey = JSON.stringify([
    issuerCik,
    source.provider,
    source.name,
    fact.taxonomy,
    fact.tag,
    fact.unit,
    fact.accessionNumber,
    fact.form,
    fact.filingDate,
    fact.reportingStart,
    fact.reportingEnd,
    fact.fiscalYear,
    fact.fiscalPeriod,
    fact.frame,
  ]);

  const snapshot: FinancialObservationSnapshot = Object.freeze({
    snapshotId: input.snapshotId,
    issuerCik,
    identityKey,
    canonicalValue,
    capturedAt: input.capturedAt.toISOString(),
    taxonomy: fact.taxonomy,
    tag: fact.tag,
    unit: fact.unit,
    value: fact.value,
    accessionNumber: fact.accessionNumber,
    form: fact.form,
    filingDate: fact.filingDate,
    reportingStart: fact.reportingStart,
    reportingEnd: fact.reportingEnd,
    fiscalYear: fact.fiscalYear,
    fiscalPeriod: fact.fiscalPeriod,
    frame: fact.frame,
    fetchedAt: fact.fetchedAt.toISOString(),
    sourceAsOf: fact.sourceAsOf?.toISOString() ?? null,
    source,
  });

  return { status: "captured", snapshot };
}

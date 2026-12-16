import type { FinancialObservationSnapshot } from "./financial-observation-history";
import {
  compareFinancialObservations,
  type ObservationComparison,
} from "./financial-observation-reconciliation";
import type { StoredFundamentalFact } from "./stored-sec-query-service";

export type ObservationTransitionKind =
  | "duplicate-snapshot-id"
  | "different-issuer"
  | "invalid-sequence"
  | "out-of-order-retrieval"
  | "different-source"
  | "source-metadata-conflict"
  | "repeated-observation"
  | "value-correction-candidate"
  | "source-as-of-change"
  | "value-and-source-as-of-change"
  | "possible-filing-revision"
  | "unlinked-observation";

export interface ObservationTransition {
  readonly previousSnapshotId: string;
  readonly nextSnapshotId: string;
  readonly kind: ObservationTransitionKind;
  readonly authoritative: false;
  readonly revisionSignal?: ObservationComparison["revisionSignal"];
}

function toFact(snapshot: FinancialObservationSnapshot): StoredFundamentalFact {
  return {
    ...snapshot,
    source: { ...snapshot.source },
    fetchedAt: new Date(snapshot.fetchedAt),
    sourceAsOf:
      snapshot.sourceAsOf === null ? null : new Date(snapshot.sourceAsOf),
  };
}

/**
 * Describes transitions between validated capture-produced snapshots.
 * Capture order is not historical market availability.
 * No transition establishes authoritative supersession.
 * No persistence or mutation is performed.
 */
export function assessObservationTransition(
  previous: FinancialObservationSnapshot,
  next: FinancialObservationSnapshot,
): ObservationTransition {
  const base = {
    previousSnapshotId: previous.snapshotId,
    nextSnapshotId: next.snapshotId,
    authoritative: false as const,
  };

  if (previous.snapshotId === next.snapshotId)
    return { ...base, kind: "duplicate-snapshot-id" };

  if (previous.issuerCik !== next.issuerCik)
    return { ...base, kind: "different-issuer" };

  const previousCapture = Date.parse(previous.capturedAt);
  const nextCapture = Date.parse(next.capturedAt);
  const previousFetch = Date.parse(previous.fetchedAt);
  const nextFetch = Date.parse(next.fetchedAt);

  if (
    !Number.isFinite(previousCapture) ||
    !Number.isFinite(nextCapture) ||
    !Number.isFinite(previousFetch) ||
    !Number.isFinite(nextFetch) ||
    previousFetch > previousCapture ||
    nextFetch > nextCapture ||
    nextCapture <= previousCapture
  )
    return { ...base, kind: "invalid-sequence" };

  if (nextFetch < previousFetch)
    return { ...base, kind: "out-of-order-retrieval" };

  if (
    previous.source.provider !== next.source.provider ||
    previous.source.name !== next.source.name
  )
    return { ...base, kind: "different-source" };

  if (previous.source.baseUrl !== next.source.baseUrl)
    return { ...base, kind: "source-metadata-conflict" };

  if (previous.identityKey === next.identityKey) {
    const valueChanged = previous.canonicalValue !== next.canonicalValue;

    const sourceAsOfChanged = previous.sourceAsOf !== next.sourceAsOf;

    if (valueChanged && sourceAsOfChanged)
      return {
        ...base,
        kind: "value-and-source-as-of-change",
      };

    if (valueChanged) return { ...base, kind: "value-correction-candidate" };

    if (sourceAsOfChanged) return { ...base, kind: "source-as-of-change" };

    return { ...base, kind: "repeated-observation" };
  }

  const comparison = compareFinancialObservations(
    toFact(previous),
    toFact(next),
  );

  if (
    comparison.comparableContext &&
    comparison.sameSource &&
    previous.frame === next.frame &&
    previous.accessionNumber !== next.accessionNumber &&
    next.filingDate > previous.filingDate &&
    (comparison.revisionSignal === "amendment-form-observed" ||
      comparison.revisionSignal === "possible-later-filing")
  )
    return {
      ...base,
      kind: "possible-filing-revision",
      revisionSignal: comparison.revisionSignal,
    };

  return {
    ...base,
    kind: "unlinked-observation",
    revisionSignal: comparison.revisionSignal,
  };
}

# Auditable Financial Observation History and Policy Authorization

## Mission 19 design checkpoint

Status: proposed persistence architecture, not an approved migration.

Baseline: Mission 18, commit
`686f3ae62f675de22bedcf584a1cfdd35936ad82`.

The objective is to support reproducible financial and Shariah
analysis through trustworthy observations, explicit historical
evidence, and reviewed policy revisions.

## Implemented contracts

Mission 19 provides:

- Test-file registration verification for API, database, and
  PostgreSQL integration suites.
- Immutable in-memory observation snapshots.
- Exact-decimal preservation and logical observation identity.
- Explicit issuer identity and source provenance.
- Non-authoritative observation transition diagnostics.
- Test-only policy review and revocation diagnostics.

These contracts do not implement durable historical storage,
authenticated review authority, or production policy execution.

## Existing persistence limitations

The fundamental_facts table retains a unique observation
identity based on company, source, concept, unit, filing,
reporting interval, fiscal context, and frame.

A correction may replace value, sourceAsOf, and fetchedAt
in the existing row.

Consequently, the current table cannot guarantee preservation
of earlier corrected values.

Historical values not retained by the system must not be
reconstructed or presented as known evidence.

## Proposed persistence model

Retain fundamental_facts as the existing current-state
projection. It is not an authoritative source-selection result.

Introduce a separately reviewed append-only observation
history model.

A history record should preserve:

- Unique database-issued snapshot identity.
- Stable company and source references.
- Normalized issuer CIK.
- Complete observation identity and reporting context.
- Original decimal representation and canonical numeric value.
- Source metadata as observed at capture time.
- Filing date, source-as-of, retrieval, and capture timestamps.
- Database recording timestamp.
- Ingestion or baseline-capture provenance.
- Evidence references and explicit evidence limitations.

The logical identity key from the in-memory contract must not
replace stable database identities.

Snapshot identifier uniqueness must be enforced by persistence.

Historical evidence must remain independently interpretable
if current source metadata changes.

Deletion, retention, foreign-key, and backup requirements
must be reviewed before selecting the physical schema.

## Atomic persistence and concurrency

A future implementation must preserve current-state updates
and their historical evidence in the same transaction.

The proposed workflow is:

1. Validate incoming issuer, source, observation, and provenance.
2. Resolve the stable observation identity.
3. Serialize conflicting writes for that identity.
4. Compare exact numeric values and source-as-of metadata.
5. Preserve required historical snapshots and evidence.
6. Apply the permitted current-state mutation.
7. Complete the ingestion audit atomically.

A failed historical write must not leave a current-state
correction committed without its required evidence.

Concurrent first inserts and concurrent corrections must be
covered by database uniqueness constraints, locking or
transaction isolation, and explicit retry semantics.

The exact locking and retry implementation requires review.

Idempotency must distinguish ingestion retries from genuinely
new observations. Capture timestamps alone are not sufficient
idempotency keys.

Repeated retrievals with equivalent numeric values and equal
source-as-of metadata must not become value corrections.

Any retrieval-event retention policy requires separate approval.

## Correction and restatement evidence

Observation transitions describe evidence, not authority.

Separate:

- Repeated observations.
- Candidate value corrections.
- Source-as-of changes.
- Combined value and source-as-of changes.
- Possible later-filing revisions.
- Source metadata conflicts.
- Unlinked or incomparable observations.

An amendment form or later filing date alone does not prove
authoritative supersession.

Cross-issuer observations must never be linked as corrections.

Reviewed linkage decisions must reference stable snapshots,
review evidence, and the exact approved policy revision.

No automatic latest-value selection is authorized.

## Temporal integrity

Keep distinct:

- Reporting period.
- Filing date.
- Source-as-of time.
- Retrieval time.
- Snapshot capture time.
- Database recording time.
- Policy review recording time.
- Policy effective time.
- Explicit evaluation time.

Capture or retrieval time does not establish historical
market availability.

Mapping authorization as-of time does not establish
financial point-in-time availability.

Historical availability claims require independently
defined and verified evidence.

## Policy authority design

Financial policy revisions require immutable references
to policy identity, revision, scope, purpose, and content digest.

Policy artifacts and their canonical digest encoding must
be defined and verified before production use.

Review decisions require authenticated reviewer authority,
verifiable evidence, recording time, and effective time.

Revocations must be auditable and must not rewrite
previous review evidence.

The current diagnostic contract accepts supplied records
for testing consistency only.

A supplied digest or reviewer identifier is not proof of
artifact authenticity or real reviewer authority.

A future trusted registry must establish the origin and
integrity of review records.

Policy application must be bound to the exact verified
artifact and approved revision.

No production policy is configured or authorized.

No financial thresholds, source precedence, or Shariah
criteria are established by this design.

## Migration and baseline capture

No schema change or migration is authorized by Mission 19.

Before implementation:

- Review table structure, constraints, indexes, and retention.
- Review concurrent ingestion behavior.
- Review transactional audit ownership.
- Review migration and recovery procedures.
- Review the cost of historical queries.

Existing current rows may be captured as a separately
identified baseline after explicit approval.

Such a baseline represents evidence available at capture
time, not reconstructed historical observation versions.

Missing prior values must remain explicitly unknown.

## Future database acceptance criteria

The persistence implementation must demonstrate:

- Initial observation history creation.
- Preservation of old and new exact-decimal values.
- Atomic current-state and historical writes.
- Rollback on history, projection, or audit failure.
- Idempotent retry behavior.
- Concurrent insertion and correction safety.
- Issuer and source isolation.
- Stable historical identities and immutable evidence.
- Deterministic bounded historical reads.
- Explicit evidence completeness and availability limitations.
- Reviewed policy artifact matching and revocation.
- Production denial without trusted policy authority.
- No provider calls from historical query paths.
- No unauthorized public route activation.

These are future acceptance criteria, not completed tests.

## Test registration guard

The workspace test command verifies registration of
discovered test files before running the existing suites.

The guard detects missing, unexpected, duplicate,
and incorrectly categorized test-file registrations.

It does not detect every possible deletion of a test
inside a registered file.

Direct package test commands do not automatically invoke
the workspace guard.

Baseline test files and test content must therefore remain
part of final change review.

## Project boundaries

Public financial routes remain inactive.

Production curated mappings remain empty.

No automatic onboarding, live provider ingestion, schema
migration, trading execution, or unsupported financial
and Shariah conclusions are introduced.

Mission 19 establishes contracts and a persistence design.

Durable history implementation and production policy
authorization require separate reviewed milestones.

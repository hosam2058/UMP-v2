import assert from "node:assert/strict";
import test from "node:test";
import { eq } from "drizzle-orm";
import { companies, createDatabase, createRepositories } from "@ump/db";
import type {
  ExternalCompany,
  ExternalFundamentalFact,
  ExternalSecFiling,
} from "../domain/models";
import { CuratedStockMappingOnboardingService } from "../identity/curated-stock-mapping-onboarding";
import {
  CURATED_STOCK_MAPPING_REGISTRY_VERSION,
  type CuratedStockMappingRegistry,
} from "../identity/curated-stock-mapping-registry";
import {
  SecIngestionService,
  type SecIngestionProvider,
  type SecSourceDescriptor,
} from "../ingestion/sec-ingestion";
import type { ProviderResult, Provenance } from "../providers/contracts";
import { createTrustedFinancialQueryRuntime } from "./trusted-financial-query-runtime";

const FLAG = "UMP_POSTGRES_INTEGRATION";
const DATABASE = "ump_v2_test";
const EXACT_DECIMAL = "987654321098765432109876543210.123456789";
class Rollback extends Error {}

function connectionString(): string {
  if (process.env[FLAG] !== "1")
    throw new Error(`${FLAG}=1 is required for PostgreSQL integration tests.`);
  const value = process.env.DATABASE_URL;
  if (!value)
    throw new Error(
      "DATABASE_URL is required for PostgreSQL integration tests.",
    );
  const url = new URL(value);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.hostname !== "127.0.0.1" ||
    url.port !== "55432" ||
    url.pathname !== `/${DATABASE}` ||
    url.username !== "ump_test"
  )
    throw new Error(
      `PostgreSQL integration tests require local ${DATABASE} on port 55432.`,
    );
  return value;
}

function registry(symbol: string, cik: string): CuratedStockMappingRegistry {
  return {
    version: CURATED_STOCK_MAPPING_REGISTRY_VERSION,
    revisions: [
      {
        mappingId: "synthetic-sec-flow",
        revision: 1,
        revisionId: "synthetic-sec-flow@1",
        effectiveFrom: "2026-01-01T00:00:00.000Z",
        changeReason: "synthetic PostgreSQL integration fixture",
        lifecycle: "active",
        instrument: {
          symbol,
          exchange: "XNAS",
          name: "Synthetic SEC Flow Issuer",
          assetType: "stock",
          currency: "USD",
          listingCountry: "US",
        },
        company: { cik, legalName: "Synthetic SEC Flow Issuer" },
        exchangeListingEvidence: {
          source: "synthetic-test-listing",
          reference: "synthetic-listing-record",
          retrievedAt: "2026-01-01T00:00:00.000Z",
        },
        secCompanyEvidence: {
          source: "synthetic-test-sec",
          reference: "synthetic-cik-record",
          retrievedAt: "2026-01-01T00:00:00.000Z",
        },
        approval: {
          status: "approved",
          approvedBy: "synthetic-test-reviewer",
          approvedAt: "2026-01-02T00:00:00.000Z",
        },
      },
    ],
    lifecycleEvents: [],
  };
}

function provenance(
  cik: string,
  resource: "facts" | "submissions",
): Provenance {
  return {
    provider: "sec-edgar",
    retrievedAt: new Date("2026-06-02T03:04:05.000Z"),
    asOf: new Date("2026-06-01T00:00:00.000Z"),
    isDelayed: false,
    sourceUrl:
      resource === "facts"
        ? `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`
        : `https://data.sec.gov/submissions/CIK${cik}.json`,
  };
}

function syntheticProvider(cik: string, calls: string[]): SecIngestionProvider {
  return {
    name: "sec-edgar",
    async resolveCompanyByCik(): Promise<ProviderResult<ExternalCompany>> {
      calls.push("company");
      return {
        data: {
          externalIdentifier: { scheme: "cik", value: cik },
          legalName: "Synthetic SEC Flow Issuer",
          country: "US",
          sicCode: null,
          sicDescription: null,
        },
        provenance: provenance(cik, "submissions"),
      };
    },
    async getCompanyFactsByCik(): Promise<
      ProviderResult<ExternalFundamentalFact[]>
    > {
      calls.push("facts");
      return {
        data: [
          {
            companyIdentifier: { scheme: "cik", value: cik },
            taxonomy: "us-gaap",
            tag: "Assets",
            unit: "USD",
            value: EXACT_DECIMAL,
            accessionNumber: "0000000001-26-000001",
            form: "10-K",
            filingDate: "2026-02-01",
            reportingStart: null,
            reportingEnd: "2025-12-31",
            fiscalYear: 2025,
            fiscalPeriod: "FY",
            frame: "CY2025Q4I",
          },
        ],
        provenance: provenance(cik, "facts"),
      };
    },
    async getFilingsByCik(): Promise<ProviderResult<ExternalSecFiling[]>> {
      calls.push("filings");
      return {
        data: [
          {
            companyIdentifier: { scheme: "cik", value: cik },
            accessionNumber: "0000000001-26-000001",
            form: "10-K",
            filingDate: "2026-02-01",
            reportDate: "2025-12-31",
            primaryDocument: "synthetic-20251231.htm",
            sourceUrl: `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/000000000126000001/synthetic-20251231.htm`,
          },
        ],
        provenance: provenance(cik, "submissions"),
      };
    },
  };
}

test("PostgreSQL: synthetic SEC fixture flows through onboarding, ingestion, trusted readiness, and rollback", async () => {
  const database = createDatabase({ connectionString: connectionString() });
  let fixtureCik = "";
  try {
    const identity = await database.pool.query<{
      current_database: string;
      current_user: string;
    }>("SELECT current_database() AS current_database, current_user");
    assert.deepEqual(identity.rows[0], {
      current_database: DATABASE,
      current_user: "ump_test",
    });
    try {
      await database.db.transaction(async (transaction) => {
        const symbol = "SYNTHFLOW";
        fixtureCik = "0000000000";
        const fixtureRegistry = registry(symbol, fixtureCik);
        const repositories = createRepositories(transaction);
        assert.deepEqual(
          await new CuratedStockMappingOnboardingService({
            repositories,
          }).onboard(fixtureRegistry),
          { inserted: 1, duplicate: 0 },
        );
        const source: SecSourceDescriptor = {
          name: "Synthetic SEC flow source",
          baseUrl: "https://data.sec.gov",
          isDelayed: false,
        };
        const providerCalls: string[] = [];
        const ingestion = new SecIngestionService({
          repositories,
          provider: syntheticProvider(fixtureCik, providerCalls),
          source,
          clock: { now: () => new Date("2026-06-02T03:05:00.000Z") },
        });
        assert.deepEqual((await ingestion.ingest(fixtureCik)).facts, {
          inserted: 1,
          duplicate: 0,
          updated: 0,
        });
        assert.deepEqual((await ingestion.ingest(fixtureCik)).facts, {
          inserted: 0,
          duplicate: 1,
          updated: 0,
        });
        assert.deepEqual(providerCalls, [
          "company",
          "facts",
          "filings",
          "company",
          "facts",
          "filings",
        ]);
        const runtime = createTrustedFinancialQueryRuntime({
          repositories,
          registry: fixtureRegistry,
          clock: () => new Date("2026-06-03T00:00:00.000Z"),
        });
        const readiness =
          await runtime.queries.assessFinancialDataReadinessByInstrument(
            { symbol, exchange: "XNAS" },
            {
              factFilter: {
                taxonomy: "us-gaap",
                tag: "Assets",
                reportingStart: null,
                reportingEnd: "2025-12-31",
              },
            },
          );
        assert.equal(readiness.status, "available");
        if (readiness.status !== "available")
          throw new Error("Expected available synthetic readiness.");
        assert.equal(readiness.mapping.revisionId, "synthetic-sec-flow@1");
        assert.equal(readiness.filings.availability, "available");
        assert.equal(readiness.filings.items[0]?.source.name, source.name);
        assert.equal(readiness.fundamentals.availability, "available");
        assert.equal(readiness.fundamentals.items[0]?.value, EXACT_DECIMAL);
        assert.equal(readiness.fundamentals.items[0]?.unit, "USD");
        assert.equal(readiness.fundamentals.items[0]?.reportingStart, null);
        assert.equal(
          readiness.fundamentals.items[0]?.reportingEnd,
          "2025-12-31",
        );
        assert.equal(
          readiness.fundamentals.items[0]?.source.baseUrl,
          "https://data.sec.gov",
        );
        assert.equal(readiness.fundamentals.provenance, "complete");
        assert.equal(readiness.freshness.status, "unknown");
        const eligibility = await runtime.eligibility.assessByInstrument(
          { symbol, exchange: "XNAS" },
          {
            analysisId: "synthetic-assets-fixture",
            inputs: [
              {
                id: "assets",
                taxonomy: "us-gaap",
                tag: "Assets",
                unit: "USD",
                reportingStart: null,
                reportingEnd: "2025-12-31",
                requireProvenance: true,
              },
            ],
          },
          {
            freshness: {
              policy: { purpose: "test-only", maxRetrievalAgeMs: 86_400_000 },
              evaluatedAt: new Date("2026-06-03T00:00:00.000Z"),
            },
          },
        );
        assert.equal(eligibility.status, "eligible");
        if (eligibility.status === "eligible") {
          assert.equal(
            eligibility.inputs[0]?.observations[0]?.value,
            EXACT_DECIMAL,
          );
          assert.equal(
            eligibility.authorization?.mappingRevisionId,
            "synthetic-sec-flow@1",
          );
          assert.equal(
            eligibility.inputs[0]?.freshness?.[0]?.status,
            "satisfied",
          );
        }
        const missingEligibility = await runtime.eligibility.assessByInstrument(
          { symbol, exchange: "XNAS" },
          {
            analysisId: "synthetic-missing-input",
            inputs: [
              {
                id: "liabilities",
                taxonomy: "us-gaap",
                tag: "Liabilities",
                unit: "USD",
                reportingStart: null,
                reportingEnd: "2025-12-31",
                requireProvenance: true,
              },
            ],
          },
        );
        assert.equal(missingEligibility.status, "blocked");
        if (
          missingEligibility.status === "blocked" &&
          "inputs" in missingEligibility
        )
          assert.deepEqual(missingEligibility.inputs[0]?.reasons, [
            "MISSING_OBSERVATION",
          ]);
        assert.deepEqual(providerCalls, [
          "company",
          "facts",
          "filings",
          "company",
          "facts",
          "filings",
        ]);
        assert.deepEqual(
          await runtime.queries.assessFinancialDataReadinessByInstrument({
            symbol: "NO-SUCH-SYNTH",
            exchange: "XNAS",
          }),
          {
            status: "unsupported-instrument",
            reason: "INSTRUMENT_NOT_IN_CURATED_REGISTRY",
          },
        );
        throw new Rollback();
      });
    } catch (error) {
      if (!(error instanceof Rollback)) throw error;
    }
    assert.notEqual(fixtureCik, "");
    assert.equal(
      (
        await database.db
          .select({ id: companies.id })
          .from(companies)
          .where(eq(companies.cik, fixtureCik))
      ).length,
      0,
      "synthetic fixture transaction must roll back",
    );
  } finally {
    await database.close();
  }
});

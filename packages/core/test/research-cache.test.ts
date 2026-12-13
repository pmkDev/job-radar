import { describe, expect, it } from "vitest";
import {
  assessEmployer,
  assessmentOf,
  cachedResearch,
  EMPLOYER_RESEARCH_PROMPT_VERSION,
  fakeAiProvider,
  JobRadarError,
  memoryDocumentStore,
  parseResearchDataset,
  recordOf,
  rememberResearch,
  researchFreshness,
  researchStoreOn,
  RESEARCH_SCHEMA_VERSION,
  RESEARCH_VALIDITY_DAYS,
  type AiCallRecord,
  type Citation,
  type DocumentStore,
  type EmployerAssessment,
  type ResearchRecord,
  type WebSearchResult,
} from "@job-radar/core";

/** Invented company and sources: nothing here describes a real company. */
const COMPANY = "Fernwood Analytics GmbH";
const KEY = "name:fernwoodanalytics";
const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 12, 12);

const source = (slug: string, quote: string): Citation => ({ url: `https://news.example.invalid/${slug}`, title: `Report ${slug}`, quote });
const answer = (label: string, citations: Citation[]): WebSearchResult => ({ text: `Finding: ${label}\nA report states this.`, citations, usage: { inputTokens: 1000, outputTokens: 100 } });
const recorded = [
  answer("50-250", [source("headcount", "Fernwood Analytics employs about 180 people at two sites.")]),
  answer("strained", [source("funding", "The company missed its last bridge round.")]),
  answer("unknown", []),
  // The employer rating: cited, so a known signal.
  answer("low", [source("ratings-page", "Fernwood Analytics: overall rating 2.4 out of 5 on the rating page.")]),
  // The four searches for legal disputes (customers, employees, competitors, authorities).
  answer("dispute", [source("customer-suit", "Fernwood Analytics is a defendant in a suit brought by a group of customers.")]),
  answer("unknown", []),
  answer("none", [source("competitors", "No proceedings between Fernwood Analytics and competitors are known.")]),
  answer("dispute", [source("regulator", "A data-protection authority opened a proceeding against Fernwood Analytics.")]),
];

/** A research result made on the day `daysAgo` before `NOW`, with the growth signal of a shrinking board. */
async function researched(daysAgo = 0): Promise<EmployerAssessment> {
  const { provider } = fakeAiProvider({ searches: recorded });
  const history = [{ day: "2026-11-14", open: 12 }, { day: "2026-11-28", open: 9 }, { day: "2026-12-12", open: 5 }];
  return assessEmployer(provider, { model: "claude-sonnet-5-5", company: COMPANY, history, now: () => NOW - daysAgo * DAY });
}

describe("researchFreshness", () => {
  it("counts a result of exactly 30 days as fresh and an older one as stale", () => {
    expect(RESEARCH_VALIDITY_DAYS).toBe(30);
    expect(researchFreshness("2026-12-12", NOW)).toEqual({ freshness: "fresh", ageDays: 0 });
    expect(researchFreshness("2026-11-12", NOW)).toEqual({ freshness: "fresh", ageDays: 30 });
    expect(researchFreshness("2026-11-11", NOW)).toEqual({ freshness: "stale", ageDays: 31 });
  });

  it("follows the injected clock, not the day of the research alone", () => {
    expect(researchFreshness("2026-12-12", NOW + 30 * DAY).freshness).toBe("fresh");
    expect(researchFreshness("2026-12-12", NOW + 31 * DAY).freshness).toBe("stale");
  });

  it("counts a result dated in the future as stale", () => {
    expect(researchFreshness("2026-12-13", NOW)).toEqual({ freshness: "stale", ageDays: -1 });
  });
});

describe("cachedResearch", () => {
  it("finds nothing for a company that was not researched", async () => {
    await expect(cachedResearch(researchStoreOn(memoryDocumentStore()), KEY, NOW)).resolves.toBeUndefined();
  });

  it("returns the stored result with its sources, for the day it is asked", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    const assessment = await researched();
    await expect(rememberResearch(store, KEY, assessment)).resolves.toBe(true);

    const found = await cachedResearch(store, KEY, NOW + 5 * DAY);

    expect(found?.freshness).toBe("fresh");
    expect(found?.ageDays).toBe(5);
    expect(found?.assessment.signals).toEqual(assessment.signals);
    expect(found?.assessment.researchedOn).toBe("2026-12-12");
    expect(found?.assessment.company).toBe(assessment.company);
    expect(found?.assessment.usage).toEqual(assessment.usage);
    await expect(cachedResearch(store, "name:other", NOW)).resolves.toBeUndefined();
  });

  it("returns a result older than 30 days as stale and keeps it", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    await rememberResearch(store, KEY, await researched(31));

    const found = await cachedResearch(store, KEY, NOW);

    expect(found).toMatchObject({ freshness: "stale", ageDays: 31 });
    await expect(cachedResearch(store, KEY, NOW)).resolves.toMatchObject({ freshness: "stale" });
    expect((await store.dataset()).research).toHaveLength(1);
  });

  it("returns a result of exactly 30 days as fresh", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    await rememberResearch(store, KEY, await researched(30));
    await expect(cachedResearch(store, KEY, NOW)).resolves.toMatchObject({ freshness: "fresh", ageDays: 30 });
  });

  it("replaces the result of a company with a new one", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    await rememberResearch(store, KEY, await researched(40));
    await rememberResearch(store, KEY, await researched(0));

    await expect(cachedResearch(store, KEY, NOW)).resolves.toMatchObject({ freshness: "fresh" });
    expect((await store.dataset()).research).toHaveLength(1);
  });

  it("treats a result of another prompt version as none, and leaves it stored", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    await rememberResearch(store, KEY, { ...(await researched()), promptVersion: "employer-research@0" });

    await expect(cachedResearch(store, KEY, NOW)).resolves.toBeUndefined();
    expect((await store.dataset()).research[0]?.record.promptVersion).toBe("employer-research@0");
    expect(EMPLOYER_RESEARCH_PROMPT_VERSION).not.toBe("employer-research@0");
  });

  it("treats a result stored in another format version as none", async () => {
    const documents = memoryDocumentStore();
    const store = researchStoreOn(documents);
    await rememberResearch(store, KEY, await researched());
    const [id] = await documents.ids();
    const document = (await documents.get(id!)) as Record<string, unknown>;

    await documents.put(id!, { ...document, schemaVersion: RESEARCH_SCHEMA_VERSION + 1 });
    await expect(cachedResearch(store, KEY, NOW)).resolves.toBeUndefined();
    await documents.put(id!, { ...document, schemaVersion: RESEARCH_SCHEMA_VERSION - 1 });
    await expect(cachedResearch(store, KEY, NOW)).resolves.toBeUndefined();
    await expect(store.dataset()).resolves.toEqual({ schemaVersion: RESEARCH_SCHEMA_VERSION, research: [] });
  });

  it("treats a damaged entry as none, and a new result replaces it", async () => {
    const documents = memoryDocumentStore();
    const store = researchStoreOn(documents);
    await rememberResearch(store, KEY, await researched());
    const [id] = await documents.ids();
    await documents.put(id!, "not an entry");

    await expect(cachedResearch(store, KEY, NOW)).resolves.toBeUndefined();
    await rememberResearch(store, KEY, await researched());
    await expect(cachedResearch(store, KEY, NOW)).resolves.toMatchObject({ freshness: "fresh" });
  });

  it("treats a store that cannot be read as empty, and reports a store that cannot be written", async () => {
    const broken: DocumentStore = {
      ...memoryDocumentStore(),
      get: () => Promise.reject(new JobRadarError("INVALID_CONFIG", "storage unavailable")),
      put: () => Promise.reject(new JobRadarError("INVALID_CONFIG", "storage unavailable")),
    };
    const store = researchStoreOn(broken);
    await expect(cachedResearch(store, KEY, NOW)).resolves.toBeUndefined();
    await expect(rememberResearch(store, KEY, await researched())).resolves.toBe(false);
  });
});

describe("the stored research", () => {
  it("keeps the researched signals only, never the growth signal or a derived figure", async () => {
    const documents = memoryDocumentStore();
    const store = researchStoreOn(documents);
    const assessment = await researched();
    // The growth signal of the history is part of the fresh result, but of no stored one.
    expect(assessment.riskSignals.map((signal) => signal.id)).toContain("growth");
    await store.put({ companyKey: KEY, record: recordOf(assessment) });

    const [id] = await documents.ids();
    expect(Object.keys((await documents.get(id!)) as object).sort()).toEqual(["companyKey", "record", "schemaVersion"]);
    const restored = assessmentOf((await store.dataset()).research[0]!.record);
    expect(restored.riskSignals.map((signal) => signal.id)).toEqual(["size", "funding", "rating", "legal", "legal"]);
    expect(restored.signals.find((signal) => signal.id === "rating")).toMatchObject({ state: "known", finding: "low", citation: { url: "https://news.example.invalid/ratings-page" } });
    expect(restored.disputes.map((dispute) => [dispute.kind, dispute.state === "known" ? dispute.finding : "unknown"])).toEqual([["customers", "dispute"], ["employees", "unknown"], ["competitors", "none"], ["authorities", "dispute"]]);
    // 50 to 250 employees: funding.strained 12 + rating.low 5 + legal.customers 8 + legal.authorities 10 = 35, capped at 30.
    expect(restored.penalty).toBe(30);
  });

  it("rejects what is not a research result, and stores nothing", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    const assessment = await researched();
    const unsourced = { ...recordOf(assessment), signals: assessment.signals.map((signal) => (signal.state === "known" ? { id: signal.id, state: "known", finding: signal.finding } : signal)) };
    await expect(store.put({ companyKey: KEY, record: unsourced as unknown as ResearchRecord })).rejects.toMatchObject({ code: "INVALID_RESEARCH" });
    await expect(store.dataset()).resolves.toEqual({ schemaVersion: RESEARCH_SCHEMA_VERSION, research: [] });
  });

  it("round-trips a dataset and replaces what the store held", async () => {
    const source = researchStoreOn(memoryDocumentStore());
    await source.put({ companyKey: KEY, record: recordOf(await researched()) });
    await source.put({ companyKey: "name:other", record: { ...recordOf(await researched(3)), company: "Other Example Ltd" } });
    const dataset = await source.dataset();
    expect(dataset.research.map((entry) => entry.companyKey)).toEqual([KEY, "name:other"]);

    const target = researchStoreOn(memoryDocumentStore());
    await target.put({ companyKey: "name:stale", record: recordOf(await researched()) });
    await target.replaceDataset(JSON.parse(JSON.stringify(dataset)));

    await expect(target.dataset()).resolves.toEqual(dataset);
  });
});

describe("a result kept for the first prompt version", () => {
  it("is still read back from a backup, has no disputes and is never offered", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    const { disputes: _disputes, ...older } = recordOf(await researched());
    const file = { schemaVersion: RESEARCH_SCHEMA_VERSION, research: [{ companyKey: KEY, record: { ...older, promptVersion: "employer-research@1" } }] };

    await store.replaceDataset(parseResearchDataset(file));

    const [stored] = (await store.dataset()).research;
    expect(stored?.record.disputes).toEqual([]);
    await expect(cachedResearch(store, KEY, NOW)).resolves.toBeUndefined();
  });

  it("is not offered when it claims the current prompt version but holds no disputes", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    await store.put({ companyKey: KEY, record: { ...recordOf(await researched()), disputes: [] } });
    await expect(cachedResearch(store, KEY, NOW)).resolves.toBeUndefined();
  });
});

describe("a result kept for the prompt version before the employer rating", () => {
  /** What `employer-research@2` kept: three signals and the disputes, no rating. */
  const withoutRating = async () => {
    const record = recordOf(await researched());
    return { ...record, signals: record.signals.slice(0, 3), promptVersion: "employer-research@2" };
  };

  it("is still read back from a backup and never offered", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    await store.replaceDataset(parseResearchDataset({ schemaVersion: RESEARCH_SCHEMA_VERSION, research: [{ companyKey: KEY, record: await withoutRating() }] }));

    expect((await store.dataset()).research[0]?.record.signals).toHaveLength(3);
    await expect(cachedResearch(store, KEY, NOW)).resolves.toBeUndefined();
  });

  it("is not offered when it claims the current prompt version but holds no rating", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    await store.put({ companyKey: KEY, record: { ...(await withoutRating()), promptVersion: EMPLOYER_RESEARCH_PROMPT_VERSION } });
    await expect(cachedResearch(store, KEY, NOW)).resolves.toBeUndefined();
  });
});

describe("parseResearchDataset", () => {
  const entry = async () => (await researchStoreOnWith(await researched())).research[0]!;
  async function researchStoreOnWith(assessment: EmployerAssessment) {
    const store = researchStoreOn(memoryDocumentStore());
    await store.put({ companyKey: KEY, record: recordOf(assessment) });
    return store.dataset();
  }
  const clone = async () => JSON.parse(JSON.stringify(await entry())) as { companyKey: string; record: Record<string, any> };
  const dataset = (...research: unknown[]) => ({ schemaVersion: 1, research });

  it("accepts an empty dataset and a stored one", async () => {
    expect(parseResearchDataset(dataset())).toEqual({ schemaVersion: 1, research: [] });
    expect(parseResearchDataset(dataset(await clone())).research).toHaveLength(1);
  });

  it("rejects a dispute without a source, in the wrong order, or with a finding it cannot have", async () => {
    const withoutSource = await clone();
    delete withoutSource.record["disputes"][0].citation;
    expect(() => parseResearchDataset(dataset(withoutSource))).toThrow(/disputes\[0\]\.citation/);

    const swapped = await clone();
    swapped.record["disputes"].reverse();
    expect(() => parseResearchDataset(dataset(swapped))).toThrow(/disputes\[0\]\.kind/);

    const invented = await clone();
    invented.record["disputes"][0].finding = "settled";
    expect(() => parseResearchDataset(dataset(invented))).toThrow(/disputes\[0\]\.finding/);

    const short = await clone();
    short.record["disputes"].pop();
    expect(() => parseResearchDataset(dataset(short))).toThrow(/expected 4 disputes/);

    const unknownWithFinding = await clone();
    unknownWithFinding.record["disputes"][1].finding = "dispute";
    expect(() => parseResearchDataset(dataset(unknownWithFinding))).toThrow(/unknown dispute has no finding/);
  });

  it("rejects a file of a newer format with the advice to update", () => {
    expect(() => parseResearchDataset({ schemaVersion: 2, research: [] })).toThrow(/update the app/);
  });

  it("rejects a field that the format does not know, so that nothing like a key slips in", async () => {
    const withKey = await clone();
    withKey.record["apiKey"] = "placeholder-not-a-key";
    expect(() => parseResearchDataset(dataset(withKey))).toThrow(/unknown field "apiKey"/);
  });

  it.each<[string, (item: { companyKey: string; record: Record<string, any> }) => void, RegExp]>([
    ["a known signal without a source", (item) => void delete item.record["signals"][0].citation, /citation/],
    ["a source that is no web address", (item) => void (item.record["signals"][0].citation.url = "javascript:alert(1)"), /web address/],
    ["a source without quoted text", (item) => void (item.record["signals"][0].citation.quote = ""), /quote/],
    ["a finding the signal cannot have", (item) => void (item.record["signals"][0].finding = "strained"), /finding/],
    ["signals in another order", (item) => void item.record["signals"].reverse(), /signals\[0\]\.id/],
    ["too few signals", (item) => void item.record["signals"].splice(2), /4 signals/],
    ["an unknown signal with a finding", (item) => void Object.assign(item.record["signals"][2], { finding: "none" }), /no finding/],
    ["an unknown signal without a reason", (item) => void delete item.record["signals"][2].reason, /reason/],
    ["a research day that is no day", (item) => void (item.record["researchedOn"] = "yesterday"), /researchedOn/],
    ["an empty company key", (item) => void (item.companyKey = " "), /companyKey/],
  ])("rejects %s", async (_name, change, message) => {
    const item = await clone();
    change(item);
    expect(() => parseResearchDataset(dataset(item))).toThrow(message);
    try {
      parseResearchDataset(dataset(item));
    } catch (error) {
      expect(error).toMatchObject({ code: "INVALID_RESEARCH" });
    }
  });

  it("rejects the same company twice", async () => {
    const [first, second] = [await clone(), await clone()];
    expect(() => parseResearchDataset(dataset(first, second))).toThrow(/second result for the same company/);
  });
});

describe("cachedResearch: telemetry", () => {
  it("reports a fresh stored result as one cache hit with zero cost, and a stale one or none as no hit", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    await rememberResearch(store, KEY, await researched());
    const records: AiCallRecord[] = [];
    const telemetry = { sink: { record: (call: AiCallRecord) => void records.push(call) }, provider: "provider-one" };

    await cachedResearch(store, "name:other", NOW, telemetry);
    await cachedResearch(store, KEY, NOW + (RESEARCH_VALIDITY_DAYS + 1) * DAY, telemetry);
    expect(records).toEqual([]);

    await cachedResearch(store, KEY, NOW + DAY, telemetry);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ provider: "provider-one", operation: "webSearch", task: "research", promptVersion: EMPLOYER_RESEARCH_PROMPT_VERSION, cacheHit: true, cost: { status: "estimated", usd: 0 } });
  });
});

import { describe, expect, it } from "vitest";
import {
  assessEmployer,
  fakeAiProvider,
  memoryDocumentStore,
  openPositionStoreOn,
  orderShortlistByTotal,
  rememberResearch,
  researchStoreOn,
  RISK_PENALTY_CAP,
  RISK_WEIGHTS,
  shortlistCompanyKey,
  shortlistRiskSignals,
  type Citation,
  type OpenPositionStore,
  type ResearchStore,
  type RiskSignal,
  type ShortlistEntry,
  type WebSearchResult,
} from "@job-radar/core";

/** Invented companies and sources: nothing here describes a real company. */
const NOW = Date.UTC(2026, 11, 12, 12);
const DAY = 86_400_000;

const entry = (postingId: string, company: string, score: number): ShortlistEntry => ({
  postingId,
  company,
  title: `Role ${postingId}`,
  locations: ["Berlin"],
  url: `https://fakeboard.invalid/${postingId}`,
  score,
  label: score >= 70 ? "strong" : score >= 40 ? "partial" : "weak",
  source: "reranker",
});

const cite = (slug: string): Citation => ({ url: `https://news.example.invalid/${slug}`, title: `Report ${slug}`, quote: `Invented statement ${slug}.` });
const found = (label: string, slug: string): WebSearchResult => ({ text: `Finding: ${label}\nA report states this.`, citations: [cite(slug)], usage: { inputTokens: 10, outputTokens: 5 } });
const nothing: WebSearchResult = { text: "Finding: unknown\nNothing found.", citations: [], usage: { inputTokens: 10, outputTokens: 5 } };

/** A research result with the signals given: strained funding and a lawsuit with customers make a heavy penalty at a small company. */
const heavy = [found("under-50", "size"), found("strained", "funding"), found("recent", "layoffs"), nothing, found("dispute", "customers"), found("dispute", "employees"), nothing, nothing];
/** One cited finding without risk: a sound financial situation. */
const light = [nothing, found("sound", "funding"), nothing, nothing, nothing, nothing, nothing, nothing];

async function research(store: ResearchStore, company: string, searches: WebSearchResult[], daysAgo = 0): Promise<void> {
  const { provider } = fakeAiProvider({ searches });
  const assessment = await assessEmployer(provider, { model: "model-1", company, history: [], now: () => NOW - daysAgo * DAY });
  const key = shortlistCompanyKey(entry("x", company, 0));
  if (key === undefined) throw new Error("the company needs a name");
  await rememberResearch(store, key, assessment);
}

describe("shortlistCompanyKey", () => {
  it("is the same for every spelling and posting of a company, and none for a posting without a company name", () => {
    expect(shortlistCompanyKey(entry("a", "Quillfeather Example GmbH", 50))).toBe(shortlistCompanyKey(entry("b", "QUILLFEATHER Example AG", 10)));
    expect(shortlistCompanyKey(entry("a", "Quillfeather Example GmbH", 50))).not.toBe(shortlistCompanyKey(entry("a", "Marblefield Example AG", 50)));
    expect(shortlistCompanyKey(entry("a", "Confidential", 50))).toBeUndefined();
    expect(shortlistCompanyKey(entry("a", "", 50))).toBeUndefined();
  });
});

describe("orderShortlistByTotal", () => {
  const penalised = (...findings: Array<RiskSignal["finding"]>): RiskSignal[] =>
    findings.map((finding) => ({ id: "layoffs", finding, source: { kind: "open-positions", open: 1, earlier: 2, daysEarlier: 30 } }) as RiskSignal);

  it("ranks a high-fit posting with a high penalty below a slightly lower-fit posting without penalty", () => {
    const entries = [entry("high", "Quillfeather Example GmbH", 90), entry("steady", "Marblefield Example AG", 80)];
    const signals = new Map([[shortlistCompanyKey(entries[0]!)!, [{ id: "layoffs", finding: "recent", source: { kind: "open-positions", open: 1, earlier: 2, daysEarlier: 30 } }, { id: "funding", finding: "strained", source: { kind: "open-positions", open: 1, earlier: 2, daysEarlier: 30 } }] as RiskSignal[]], [shortlistCompanyKey(entries[1]!)!, [] as RiskSignal[]]]);
    const ordered = orderShortlistByTotal(entries, signals);
    expect(ordered.map(({ entry: { postingId } }) => postingId)).toEqual(["steady", "high"]);
    expect(ordered.map(({ fit, penalty, total }) => ({ fit, penalty, total }))).toEqual([
      { fit: 80, penalty: 0, total: 80 },
      { fit: 90, penalty: 22, total: 70 },
    ]);
    expect(ordered.map(({ researched }) => researched)).toEqual([true, true]);
  });

  it("demotes by 30 % of the fit at most and drops no posting", () => {
    const entries = [entry("a", "Quillfeather Example GmbH", 100), entry("b", "Marblefield Example AG", 40), entry("c", "Lanternreach Example Ltd", 10)];
    const everything = penalised("recent");
    const signals = new Map(entries.map((item) => [shortlistCompanyKey(item)!, [...everything, ...everything.map((signal) => ({ ...signal, id: "growth", finding: "shrinking" }) as RiskSignal), { id: "funding", finding: "strained", source: everything[0]!.source } as RiskSignal, { id: "rating", finding: "low", source: everything[0]!.source } as RiskSignal, { id: "legal", finding: "customers", source: everything[0]!.source } as RiskSignal, { id: "legal", finding: "authorities", source: everything[0]!.source } as RiskSignal]]));
    const ordered = orderShortlistByTotal(entries, signals);
    expect(ordered).toHaveLength(3);
    expect(ordered.map(({ penalty }) => penalty)).toEqual([RISK_PENALTY_CAP, RISK_PENALTY_CAP, RISK_PENALTY_CAP]);
    expect(ordered.map(({ total }) => total)).toEqual([70, 28, 7]);
    for (const { fit, total } of ordered) expect(total).toBeGreaterThanOrEqual(Math.round(fit * 0.7));
  });

  it("keeps the fit as the total of a posting without research and orders those by fit alone", () => {
    const entries = [entry("low", "Quillfeather Example GmbH", 30), entry("mid", "Marblefield Example AG", 55), entry("none", "", 70), entry("top", "Lanternreach Example Ltd", 90)];
    const ordered = orderShortlistByTotal(entries, new Map());
    expect(ordered.map(({ entry: { postingId } }) => postingId)).toEqual(["top", "none", "mid", "low"]);
    expect(ordered.every(({ researched, penalty }) => !researched && penalty === 0)).toBe(true);
    expect(ordered.map(({ fit, total }) => [fit, total])).toEqual([[90, 90], [70, 70], [55, 55], [30, 30]]);
  });

  it("mixes researched and unresearched postings by total, breaking a tie by the higher fit, then by the order of the list", () => {
    const entries = [entry("a", "Quillfeather Example GmbH", 70), entry("b", "Marblefield Example AG", 80), entry("c", "Lanternreach Example Ltd", 70), entry("d", "Brightmoor Example SA", 70)];
    // b loses 12 points of 80 (rounded 70); a, c and d are equal at 70; d keeps its fit as total.
    const signals = new Map([[shortlistCompanyKey(entries[1]!)!, [{ id: "funding", finding: "strained", source: penalised("recent")[0]!.source }] as RiskSignal[]]]);
    const ordered = orderShortlistByTotal(entries, signals);
    expect(ordered.map(({ total }) => total)).toEqual([70, 70, 70, 70]);
    // b (fit 80) comes first on the tie, then the three with fit 70 in list order.
    expect(ordered.map(({ entry: { postingId } }) => postingId)).toEqual(["b", "a", "c", "d"]);
  });

  it("uses the weights it is given", () => {
    const entries = [entry("a", "Quillfeather Example GmbH", 80)];
    const signals = new Map([[shortlistCompanyKey(entries[0]!)!, penalised("recent")]]);
    expect(orderShortlistByTotal(entries, signals)[0]?.penalty).toBe(10);
    const table = RISK_WEIGHTS.map((row) => ({ size: row.size, weights: { ...row.weights, "layoffs.recent": 20 } }));
    expect(orderShortlistByTotal(entries, signals, table)[0]).toMatchObject({ penalty: 20, total: 64 });
  });

  it("gives the same postings in a new order, and does not change its input", () => {
    const entries = [entry("a", "Quillfeather Example GmbH", 90), entry("b", "Marblefield Example AG", 85)];
    const copy = structuredClone(entries);
    const ordered = orderShortlistByTotal(entries, new Map());
    expect(entries).toEqual(copy);
    expect(ordered.map((row) => row.entry)).toEqual(entries);
  });
});

describe("shortlistRiskSignals", () => {
  it("reads the fresh research of each company from the store and makes no research request", async () => {
    const research$ = researchStoreOn(memoryDocumentStore());
    await research(research$, "Quillfeather Example GmbH", heavy);
    await research(research$, "Marblefield Example AG", light);
    const entries = [entry("a", "Quillfeather Example GmbH", 90), entry("b", "Marblefield Example AG", 80), entry("c", "Lanternreach Example Ltd", 85)];
    const signals = await shortlistRiskSignals(entries, { research: research$, now: () => NOW });
    expect([...signals.keys()].sort()).toEqual([shortlistCompanyKey(entries[0]!)!, shortlistCompanyKey(entries[1]!)!].sort());
    expect(signals.get(shortlistCompanyKey(entries[2]!)!)).toBeUndefined();
    const ordered = orderShortlistByTotal(entries, signals);
    // Quillfeather: under 50 employees, strained funding 15 + recent layoffs 12 + two disputes 10 + 12 = capped at 30.
    expect(ordered.map(({ entry: { postingId }, total }) => [postingId, total])).toEqual([["c", 85], ["b", 80], ["a", 63]]);
    expect(ordered.map(({ researched }) => researched)).toEqual([false, true, true]);
  });

  it("leaves out a result older than 30 days: the posting is not researched again by itself and counts as unresearched", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    await research(store, "Quillfeather Example GmbH", heavy, 31);
    const entries = [entry("a", "Quillfeather Example GmbH", 90)];
    const signals = await shortlistRiskSignals(entries, { research: store, now: () => NOW });
    expect(signals.size).toBe(0);
  });

  it("adds the growth signal from the open positions of a researched company only", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    await research(store, "Quillfeather Example GmbH", light);
    const positions: OpenPositionStore = openPositionStoreOn(memoryDocumentStore());
    const history = [[40, 12], [26, 9], [12, 5], [0, 3]] as const;
    for (const [daysAgo, open] of history) {
      const day = new Date(NOW - daysAgo * DAY).toISOString().slice(0, 10);
      await positions.record([{ company: shortlistCompanyKey(entry("x", "Quillfeather Example GmbH", 0))!, open }, { company: shortlistCompanyKey(entry("x", "Marblefield Example AG", 0))!, open }], day);
    }
    const entries = [entry("a", "Quillfeather Example GmbH", 80), entry("b", "Marblefield Example AG", 80)];
    const signals = await shortlistRiskSignals(entries, { research: store, openPositions: positions, now: () => NOW });
    const ordered = orderShortlistByTotal(entries, signals);
    expect(ordered.find(({ researched }) => researched)).toMatchObject({ penalty: 10, total: 72 });
    expect(ordered.find(({ researched }) => !researched)).toMatchObject({ penalty: 0, total: 80 });
  });

  it("treats a store that cannot be read as no research, and rejects nothing", async () => {
    const broken: ResearchStore = { ...researchStoreOn(memoryDocumentStore()), get: async () => Promise.reject(new Error("storage is blocked")) };
    const signals = await shortlistRiskSignals([entry("a", "Quillfeather Example GmbH", 90)], { research: broken, now: () => NOW });
    expect(signals.size).toBe(0);
  });
});

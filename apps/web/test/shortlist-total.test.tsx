// @vitest-environment happy-dom
import {
  assessEmployer,
  defaultAiTaskSettings,
  fakeAiProvider,
  jobSummary,
  memoryDocumentStore,
  rememberResearch,
  researchStoreOn,
  shortlistCompanyKey,
  shortlistStoreOn,
  SHORTLIST_SCHEMA_VERSION,
  type AiProvider,
  type AiProviderId,
  type Citation,
  type JobSummary,
  type ProfileMaster,
  type ProfileVariant,
  type ResearchStore,
  type Shortlist,
  type ShortlistEntry,
  type WebSearchResult,
} from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShortlistView, type ShortlistActions } from "../src/components/ShortlistView.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";

/** Invented data only: the companies, postings and sources are made up and say nothing about real companies. */
const NOW = Date.UTC(2026, 11, 12, 12);
const DAY = 86_400_000;
const master: ProfileMaster = { positions: [], skills: [{ id: "skill-1", name: "Rust", years: 4 }], languages: [], education: [], certifications: [], contact: [] };
const variant: ProfileVariant = { id: "backend", label: "Backend", targetRole: "Backend Engineer", rolePresets: [], skillWeights: [{ skill: "Rust", weight: 5 }], conditions: {}, factIds: ["skill-1"] };
const QUILL = "Quillfeather Example GmbH";
const MARBLE = "Marblefield Example AG";
const LANTERN = "Lanternreach Example Ltd";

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
const stored = (...entries: ShortlistEntry[]): Shortlist => ({ schemaVersion: SHORTLIST_SCHEMA_VERSION, variantId: variant.id, computedAt: "2026-12-12T10:00:00.000Z", profileVersion: 1, considered: 10, passedFilters: 5, reranker: true, failedBatches: 0, entries });

const cite = (slug: string): Citation => ({ url: `https://news.example.invalid/${slug}`, title: `Report ${slug}`, quote: `Invented statement ${slug}.` });
const found = (label: string, slug: string): WebSearchResult => ({ text: `Finding: ${label}\nA report states this.`, citations: [cite(slug)] });
const nothing: WebSearchResult = { text: "Finding: unknown\nNothing found.", citations: [] };
/** Under 50 employees, strained funding, recent layoffs and two disputes: far above the cap, so the penalty is 30 %. */
const heavy = [found("under-50", "size"), found("strained", "funding"), found("recent", "layoffs"), nothing, found("dispute", "customers"), found("dispute", "employees"), nothing, nothing];
/** A cited finding without risk. */
const light = [nothing, found("sound", "funding"), nothing, nothing, nothing, nothing, nothing, nothing];

async function research(store: ResearchStore, company: string, searches: WebSearchResult[], daysAgo = 0): Promise<void> {
  const { provider } = fakeAiProvider({ searches });
  const assessment = await assessEmployer(provider, { model: "model-1", company, history: [], now: () => NOW - daysAgo * DAY });
  await rememberResearch(store, shortlistCompanyKey(entry("x", company, 0))!, assessment);
}

const CONFIGURED: ReadonlySet<AiProviderId> = new Set(["browser", "anthropic", "ollama"]);
let container: HTMLElement | undefined;

function show(actions: Partial<ShortlistActions>, messages: Messages = en): HTMLElement {
  const full: ShortlistActions = { jobs: [], postings: new Map(), onOpen: () => undefined, master, profileVersion: 1, settings: defaultAiTaskSettings(), configured: CONFIGURED, providerFor: () => undefined, now: () => NOW, ...actions };
  if (container) render(null, container);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  render(<ShortlistView key={variant.id} variant={variant} messages={messages} actions={full} />, container);
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

const rowsOf = (root: HTMLElement) =>
  [...root.querySelectorAll("tbody tr")].map((row) => ({
    id: row.getAttribute("data-posting"),
    rank: row.querySelector(".rank")?.textContent,
    fit: row.querySelector('[data-part="score"]')?.textContent,
    total: row.querySelector('[data-part="total"] strong')?.textContent,
    researched: row.querySelector('[data-part="total"]')?.getAttribute("data-researched"),
    note: row.querySelector('[data-part="total"] .detail-note')?.textContent,
    marked: row.querySelector('[data-part="not-researched"]')?.textContent,
  }));

async function shortlistWith(entries: ShortlistEntry[]) {
  const store = shortlistStoreOn(memoryDocumentStore());
  await store.put(stored(...entries));
  return store;
}

describe.each([
  ["English", en],
  ["German", de],
] as const)("the shortlist order by total score in %s", (_language, messages) => {
  it("shows fit, penalty and total, ranks a high fit with a high penalty below a slightly lower fit without one, and marks the unresearched", async () => {
    const researchStore = researchStoreOn(memoryDocumentStore());
    await research(researchStore, QUILL, heavy);
    await research(researchStore, MARBLE, light);
    const store = await shortlistWith([entry("a", QUILL, 90), entry("b", MARBLE, 80), entry("c", LANTERN, 85)]);
    const root = show({ store, research: researchStore }, messages);
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(3));
    expect(rowsOf(root)).toEqual([
      { id: "c", rank: "1", fit: "85", total: "85", researched: "false", note: undefined, marked: messages.shortlist.notResearched },
      { id: "b", rank: "2", fit: "80", total: "80", researched: "true", note: messages.shortlist.fitLess(80, 0), marked: undefined },
      { id: "a", rank: "3", fit: "90", total: "63", researched: "true", note: messages.shortlist.fitLess(90, 30), marked: undefined },
    ]);
  });

  it("keeps every posting on the list however heavy the risk", async () => {
    const researchStore = researchStoreOn(memoryDocumentStore());
    await research(researchStore, QUILL, heavy);
    const store = await shortlistWith([entry("a", QUILL, 100), entry("b", QUILL, 10)]);
    const root = show({ store, research: researchStore }, messages);
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(2));
    expect(rowsOf(root).map(({ id, fit, total }) => [id, fit, total])).toEqual([["a", "100", "70"], ["b", "10", "7"]]);
  });
});

describe("the shortlist order by total score", () => {
  it("orders by fit alone and marks every posting while no research is kept", async () => {
    const store = await shortlistWith([entry("a", QUILL, 90), entry("b", MARBLE, 60), entry("c", "Confidential", 75)]);
    const root = show({ store, research: researchStoreOn(memoryDocumentStore()) });
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(3));
    expect(rowsOf(root).map(({ id, total, marked }) => [id, total, marked])).toEqual([["a", "90", en.shortlist.notResearched], ["c", "75", en.shortlist.notResearched], ["b", "60", en.shortlist.notResearched]]);
  });

  it("orders by fit alone without a research store", async () => {
    const store = await shortlistWith([entry("a", MARBLE, 60), entry("b", QUILL, 90)]);
    const root = show({ store });
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(2));
    expect(rowsOf(root).map(({ id, researched }) => [id, researched])).toEqual([["b", "false"], ["a", "false"]]);
  });

  it("does not count research older than 30 days: the posting is marked and a new research is up to the user", async () => {
    const researchStore = researchStoreOn(memoryDocumentStore());
    await research(researchStore, QUILL, heavy, 31);
    const store = await shortlistWith([entry("a", QUILL, 90)]);
    const root = show({ store, research: researchStore });
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(1));
    expect(rowsOf(root)[0]).toMatchObject({ total: "90", researched: "false", marked: en.shortlist.notResearched });
  });

  it("follows the weights of the user", async () => {
    const researchStore = researchStoreOn(memoryDocumentStore());
    await research(researchStore, MARBLE, [nothing, found("strained", "funding"), nothing, nothing, nothing, nothing, nothing, nothing]);
    const store = await shortlistWith([entry("a", MARBLE, 100)]);
    const table = [
      ...["under-50", "50-250", "250-1000", "over-1000", "unknown"].map((size) => ({
        size: size as "under-50",
        weights: { "growth.shrinking": 10, "funding.strained": 20, "legal.customers": 8, "legal.employees": 10, "legal.competitors": 5, "legal.authorities": 10, "layoffs.recent": 10, "rating.low": 5 },
      })),
    ];
    const root = show({ store, research: researchStore, riskWeights: table });
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(1));
    expect(rowsOf(root)[0]).toMatchObject({ total: "80", note: en.shortlist.fitLess(100, 20) });
  });

  it("makes no research request when the list is shown or computed", async () => {
    const researchStore = researchStoreOn(memoryDocumentStore());
    await research(researchStore, QUILL, heavy);
    const jobs: JobSummary[] = [
      jobSummary({ source: "fakeboard", nativeId: "a1", company: QUILL, title: "Backend Engineer", url: "https://fakeboard.invalid/a1", locations: ["Berlin"], workModel: "Remote" }),
      jobSummary({ source: "fakeboard", nativeId: "a2", company: LANTERN, title: "Backend Engineer Rust", url: "https://fakeboard.invalid/a2", locations: ["Berlin"], workModel: "Remote" }),
    ];
    const fake = fakeAiProvider({ structured: [JSON.stringify({ results: [{ posting: 1, score: 90, label: "strong" }, { posting: 2, score: 85, label: "strong" }] })] });
    const provider: AiProvider = fake.provider;
    const settings = defaultAiTaskSettings();
    const root = show({ jobs, research: researchStore, providerFor: () => provider, settings: { ...settings, embedding: { ...settings.embedding, enabled: false } } });
    await act(async () => undefined);
    root.querySelector<HTMLButtonElement>('button[data-action="compute-shortlist"]')!.click();
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(2));
    // Ranking happened, research was only read: no request asked the web for anything.
    expect(fake.requests.length).toBeGreaterThan(0);
    expect(fake.requests.filter((request) => "query" in request)).toEqual([]);
    expect(rowsOf(root).map(({ researched }) => researched).sort()).toEqual(["false", "true"]);
  });
});

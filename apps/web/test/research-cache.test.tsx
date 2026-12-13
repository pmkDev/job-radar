// @vitest-environment happy-dom
import {
  assessEmployer,
  cachedResearch,
  companyIdentity,
  fakeAiProvider,
  JobRadarError,
  memoryDocumentStore,
  parseProfile,
  profileStoreOn,
  PROFILE_SCHEMA_VERSION,
  rememberResearch,
  researchStoreOn,
  type AiProvider,
  type Citation,
  type ResearchStore,
  type WebSearchResult,
} from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_KEY_VARS } from "../src/ai-keys.js";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import type { RadarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import "./support/reset-address.js";
import { jobRow } from "./support/job-rows.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { sourceLine } from "./support/radar-view.js";

/** The clock of the examples: 2026-12-12, noon. */
const NOW = Date.UTC(2026, 11, 12, 12);
const DAY = 86_400_000;

/** Invented companies and sources only. */
const lead = jobRow({ id: "fakeboard:b1", title: "Fleet Tools Lead", company: "Brightloom Example GmbH", url: "https://fakeboard.invalid/b1" });
const second = jobRow({ id: "fakeboard:b2", title: "Release Engineer", company: "Brightloom Example", url: "https://fakeboard.invalid/b2" });
const other = jobRow({ id: "fakeboard:a1", title: "Data Analyst", company: "Globex Example", url: "https://fakeboard.invalid/a1" });
const view: RadarView = { rows: [lead, second, other], sources: [{ ...sourceLine("fakeboard", "ok"), jobs: 3 }], fetchedAt: NOW - DAY };
const KEY = companyIdentity({ id: lead.id, source: lead.sourceId, company: lead.company });

const PLACEHOLDER = "placeholder-ai-key";
const POSTING_TEXT = "Must-haves\nPeople leadership: You have led a team of engineers for at least a year.";

const source = (slug: string, quote: string): Citation => ({ url: `https://news.example.invalid/${slug}`, title: `Report ${slug}`, quote });
const answer = (label: string, citations: Citation[]): WebSearchResult => ({ text: `Finding: ${label}\nA report says so.`, citations });
const recorded = (suffix = ""): WebSearchResult[] => [
  answer("50-250", [source("headcount", `Brightloom Example employs about 180 people.${suffix}`)]),
  answer("strained", [source("funding", `The company is still looking for a new investor.${suffix}`)]),
  answer("recent", [source("layoffs", `Brightloom Example cut 20 positions in spring 2026.${suffix}`)]),
  // The employer rating: none found.
  answer("unknown", []),
  // The four kinds of legal dispute: none found.
  answer("unknown", []),
  answer("unknown", []),
  answer("unknown", []),
  answer("unknown", []),
];

const profile = parseProfile({
  schemaVersion: PROFILE_SCHEMA_VERSION,
  profileId: "research-cache-tests",
  profileVersion: 1,
  master: { positions: [{ id: "pos-lead", title: "Team Lead", company: "Marblefield Example AG", start: "2021-03", achievements: [] }], skills: [], languages: [], education: [], certifications: [], contact: [] },
  variants: [{ id: "lead", label: "Engineering lead", targetRole: "Lead", rolePresets: [], skillWeights: [], conditions: {}, factIds: ["pos-lead"] }],
});
const verdict = JSON.stringify({
  mustHavesMet: [{ requirement: "People leadership", quote: "led a team of engineers for at least a year", factId: "pos-lead" }],
  mustHavesMissing: [],
  niceToHavesMet: [],
  niceToHavesMissing: [],
  impression: "A close fit.",
  score: 80,
});

let container: HTMLElement | undefined;
afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

/** Researches the invented company `daysAgo` days before `NOW` and keeps the result in `store`, as an earlier visit did. */
async function researchedEarlier(store: ResearchStore, daysAgo: number, promptVersion?: string) {
  const { provider } = fakeAiProvider({ searches: recorded(" (earlier)") });
  const assessment = await assessEmployer(provider, { model: "claude-sonnet-5-5", company: lead.company, history: [], now: () => NOW - daysAgo * DAY });
  await rememberResearch(store, KEY, promptVersion === undefined ? assessment : { ...assessment, promptVersion });
}

interface Options {
  store?: ResearchStore;
  withProfile?: boolean;
  /** Replaces the provider that answers the searches. */
  provider?: AiProvider;
  messages?: Messages;
}

async function mount({ store, withProfile = false, provider, messages = en }: Options = {}) {
  const fake = fakeAiProvider({ searches: recorded(), structured: [verdict] });
  window.history.replaceState(null, "", "/");
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ sort: { key: "title", direction: "asc" }, filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_KEY_VARS.anthropic]: PLACEHOLDER }),
  });
  const profileStore = profileStoreOn(memoryDocumentStore());
  if (withProfile) await profileStore.save(profile);
  render(
    <App
      load={async () => view}
      messages={messages}
      storage={storage}
      markStore={memoryMarkStore()}
      {...(withProfile ? { profileStore } : {})}
      {...(store ? { researchStore: store } : {})}
      createAiProvider={() => provider ?? fake.provider}
      loadText={async () => POSTING_TEXT}
      plugins={[]}
      now={() => NOW}
    />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelector("tbody tr")).not.toBeNull());
  return { root: container, fake };
}

const rowOf = (root: HTMLElement, title: string) => [...root.querySelectorAll<HTMLElement>("tbody tr")].find((item) => item.querySelector(".name")?.textContent === title)!;
const openDetail = async (root: HTMLElement, title: string) => {
  act(() => rowOf(root, title).click());
  await vi.waitFor(() => expect(root.querySelector(".detail")).not.toBeNull());
};
const button = (root: HTMLElement) => root.querySelector<HTMLButtonElement>("button.research-employer");
const panel = (root: HTMLElement) => root.querySelector<HTMLElement>(".employer-research");
const quoteOf = (root: HTMLElement, signal: string) => root.querySelector(`.research-signal[data-signal='${signal}'] q`)?.textContent;

describe("research kept for 30 days", () => {
  it("stores a finished research, and a later visit shows it for another posting of the company without a request", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    const first = await mount({ store });
    await openDetail(first.root, "Fleet Tools Lead");
    act(() => button(first.root)!.click());
    await vi.waitFor(() => expect(first.root.querySelector(".research-signals")).not.toBeNull());
    expect(first.fake.requests).toHaveLength(8);
    await vi.waitFor(async () => expect((await store.dataset()).research.map((entry) => entry.companyKey)).toEqual([KEY]));
    render(null, first.root);
    first.root.remove();

    // A new visit: nothing in memory, the same store, the other spelling of the company's name.
    const later = await mount({ store });
    await openDetail(later.root, "Release Engineer");
    await vi.waitFor(() => expect(later.root.querySelector(".research-signals")).not.toBeNull());

    expect(later.fake.requests).toHaveLength(0);
    expect(quoteOf(later.root, "size")).toBe("Brightloom Example employs about 180 people.");
    expect(panel(later.root)?.textContent).toContain("Researched on 2026-12-12.");
    expect(panel(later.root)?.querySelector(".research-kept")?.textContent).toContain("30 days");
    expect(panel(later.root)?.querySelector("[data-part='research-stale']")).toBeNull();
    expect(button(later.root)?.textContent).toBe("Research again");

    // Another company has no result.
    act(() => later.root.querySelector<HTMLButtonElement>(".detail-bar button.plain")!.click());
    await vi.waitFor(() => expect(later.root.querySelector(".detail")).toBeNull());
    await openDetail(later.root, "Data Analyst");
    expect(later.root.querySelector(".research-signals")).toBeNull();
    expect(later.fake.requests).toHaveLength(0);
  });

  it("keeps a result of exactly 30 days fresh and marks an older one as stale, without deleting it", async () => {
    const fresh = researchStoreOn(memoryDocumentStore());
    await researchedEarlier(fresh, 30);
    const one = await mount({ store: fresh });
    await openDetail(one.root, "Fleet Tools Lead");
    await vi.waitFor(() => expect(one.root.querySelector(".research-signals")).not.toBeNull());
    expect(panel(one.root)?.textContent).toContain("Researched on 2026-11-12.");
    expect(panel(one.root)?.querySelector("[data-part='research-stale']")).toBeNull();
    expect(panel(one.root)?.querySelector(".research-kept")).not.toBeNull();
    render(null, one.root);
    one.root.remove();

    const old = researchStoreOn(memoryDocumentStore());
    await researchedEarlier(old, 31);
    const two = await mount({ store: old });
    await openDetail(two.root, "Fleet Tools Lead");
    await vi.waitFor(() => expect(two.root.querySelector(".research-signals")).not.toBeNull());
    expect(panel(two.root)?.textContent).toContain("Researched on 2026-11-11.");
    expect(panel(two.root)?.querySelector("[data-part='research-stale']")?.textContent).toContain("older than 30 days");
    expect(panel(two.root)?.querySelector(".research-kept")).toBeNull();
    expect(button(two.root)?.textContent).toBe("Research again");
    expect(two.fake.requests).toHaveLength(0);
    expect((await old.dataset()).research).toHaveLength(1);
  });

  it("takes a stale result out of the risk penalty and a fresh one into it", async () => {
    const riskFor = async (daysAgo: number) => {
      const store = researchStoreOn(memoryDocumentStore());
      await researchedEarlier(store, daysAgo);
      const { root } = await mount({ store, withProfile: true });
      await openDetail(root, "Fleet Tools Lead");
      await vi.waitFor(() => expect(root.querySelector(".research-signals")).not.toBeNull());
      await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>("button.explain-fit")?.disabled).toBe(false));
      act(() => root.querySelector<HTMLElement>("button.explain-fit")?.click());
      await vi.waitFor(() => expect(root.querySelector(".risk")).not.toBeNull());
      const result = { penalty: root.querySelector(".risk-figure[data-figure='penalty']")?.textContent, unknown: root.querySelector(".risk-unknown")?.textContent };
      render(null, root);
      root.remove();
      return result;
    };

    // 50 to 250 employees: funding.strained 12 + layoffs.recent 10.
    expect(await riskFor(30)).toEqual({ penalty: "Risk penalty22 %", unknown: "3 of 6 signals unknown" });
    expect(await riskFor(31)).toEqual({ penalty: "Risk penalty0 %", unknown: "6 of 6 signals unknown" });
  });

  it("does not show a result made with another prompt version", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    await researchedEarlier(store, 1, "employer-research@0");
    const { root, fake } = await mount({ store });
    await openDetail(root, "Fleet Tools Lead");
    // Give the lookup time to finish before asserting that it found nothing.
    await vi.waitFor(async () => expect(await cachedResearch(store, KEY, NOW)).toBeUndefined());

    expect(root.querySelector(".research-signals")).toBeNull();
    expect(button(root)?.textContent).toBe("Research employer");
    expect(fake.requests).toHaveLength(0);
  });
});

describe("research again", () => {
  const shown = async (store: ResearchStore) => {
    const mounted = await mount({ store });
    await openDetail(mounted.root, "Fleet Tools Lead");
    await vi.waitFor(() => expect(mounted.root.querySelector(".research-signals")).not.toBeNull());
    return mounted;
  };

  it("asks for the estimate again, and keeps the old result and the store when it is cancelled", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    await researchedEarlier(store, 31);
    const { root, fake } = await shown(store);

    act(() => button(root)!.click());

    await vi.waitFor(() => expect(root.querySelector(".research-cost")).not.toBeNull());
    const ask = root.querySelector<HTMLElement>(".research-cost")!;
    expect(ask.querySelector("[data-part='research-replaces']")?.textContent).toBe("A new research replaces the result of 2026-11-11. If you cancel, the old result stays.");
    expect(ask.querySelector("[data-part='research-estimate']")?.textContent).toMatch(/^Estimated cost: up to \$0\.\d+$/);
    expect(fake.requests).toHaveLength(0);

    act(() => ask.querySelector<HTMLButtonElement>("[data-choice='decline']")!.click());

    expect(root.querySelector(".research-cost")).toBeNull();
    expect(fake.requests).toHaveLength(0);
    expect(quoteOf(root, "size")).toBe("Brightloom Example employs about 180 people. (earlier)");
    expect(panel(root)?.textContent).toContain("Researched on 2026-11-11.");
    expect((await cachedResearch(store, KEY, NOW))?.assessment.researchedOn).toBe("2026-11-11");
    expect(button(root)?.disabled).toBe(false);
  });

  it("replaces the result in the panel and in the store only after the estimate is confirmed", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    await researchedEarlier(store, 31);
    const { root, fake } = await shown(store);

    act(() => button(root)!.click());
    await vi.waitFor(() => expect(root.querySelector(".research-cost")).not.toBeNull());
    expect(fake.requests).toHaveLength(0);
    act(() => root.querySelector<HTMLButtonElement>(".research-cost [data-choice='confirm']")!.click());

    await vi.waitFor(() => expect(quoteOf(root, "size")).toBe("Brightloom Example employs about 180 people."));
    expect(fake.requests).toHaveLength(8);
    expect(panel(root)?.textContent).toContain("Researched on 2026-12-12.");
    expect(panel(root)?.querySelector("[data-part='research-stale']")).toBeNull();
    await vi.waitFor(async () => expect((await cachedResearch(store, KEY, NOW))).toMatchObject({ freshness: "fresh", ageDays: 0 }));
    expect((await store.dataset()).research).toHaveLength(1);
  });

  it("keeps the old result and the store when the new research fails", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    await researchedEarlier(store, 31);
    const provider: AiProvider = { ...fakeAiProvider({ searches: [] }).provider, searchWeb: () => Promise.reject(new JobRadarError("RATE_LIMITED", "Rate limit reached, try again later")) };
    const { root } = await mount({ store, provider });
    await openDetail(root, "Fleet Tools Lead");
    await vi.waitFor(() => expect(root.querySelector(".research-signals")).not.toBeNull());

    act(() => button(root)!.click());
    await vi.waitFor(() => expect(root.querySelector(".research-cost")).not.toBeNull());
    act(() => root.querySelector<HTMLButtonElement>(".research-cost [data-choice='confirm']")!.click());
    await vi.waitFor(() => expect(root.querySelector(".employer-research .problem")).not.toBeNull());

    expect(panel(root)?.textContent).toContain("Researched on 2026-11-11.");
    expect((await cachedResearch(store, KEY, NOW))?.assessment.researchedOn).toBe("2026-11-11");
  });
});

describe("a research store that cannot be written", () => {
  it("keeps the result for this visit and says that it will be requested again", async () => {
    const documents = memoryDocumentStore();
    const store = researchStoreOn({ ...documents, put: () => Promise.reject(new JobRadarError("INVALID_CONFIG", "storage unavailable")) });
    const { root } = await mount({ store });
    await openDetail(root, "Fleet Tools Lead");

    act(() => button(root)!.click());

    await vi.waitFor(() => expect(root.querySelector("[data-part='research-not-stored']")).not.toBeNull());
    expect(root.querySelector("[data-part='research-not-stored']")?.textContent).toContain("could not be stored");
    expect(root.querySelector(".research-signals")).not.toBeNull();
  });

  it("is read as empty when it cannot be read, and the research still works", async () => {
    const store = researchStoreOn({ ...memoryDocumentStore(), get: () => Promise.reject(new JobRadarError("INVALID_CONFIG", "storage unavailable")) });
    const { root, fake } = await mount({ store });
    await openDetail(root, "Fleet Tools Lead");

    act(() => button(root)!.click());
    await vi.waitFor(() => expect(root.querySelector(".research-signals")).not.toBeNull());

    expect(fake.requests).toHaveLength(8);
  });
});

describe("in German", () => {
  it("says that a result is stale and what a new research replaces", async () => {
    const store = researchStoreOn(memoryDocumentStore());
    await researchedEarlier(store, 31);
    const { root } = await mount({ store, messages: de });
    await openDetail(root, "Fleet Tools Lead");
    await vi.waitFor(() => expect(root.querySelector(".research-signals")).not.toBeNull());

    expect(panel(root)?.querySelector("[data-part='research-stale']")?.textContent).toContain("älter als 30 Tage");
    act(() => button(root)!.click());
    await vi.waitFor(() => expect(root.querySelector(".research-cost")).not.toBeNull());
    expect(root.querySelector("[data-part='research-replaces']")?.textContent).toBe("Eine neue Recherche ersetzt das Ergebnis vom 2026-11-11. Wenn Du abbrichst, bleibt das alte Ergebnis.");
  });
});

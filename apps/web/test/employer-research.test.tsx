// @vitest-environment happy-dom
import { fakeAiProvider, JobRadarError, memoryDocumentStore, parseProfile, profileStoreOn, PROFILE_SCHEMA_VERSION, type AiProvider, type Citation, type WebSearchResult } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_KEY_VARS } from "../src/ai-keys.js";
import { AI_TASKS_STORAGE_KEY } from "../src/ai-task-settings.js";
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

const lead = jobRow({ id: "fakeboard:b1", title: "Fleet Tools Lead", company: "Brightloom Example GmbH", url: "https://fakeboard.invalid/b1" });
const second = jobRow({ id: "fakeboard:b2", title: "Release Engineer", company: "Brightloom Example", url: "https://fakeboard.invalid/b2" });
const other = jobRow({ id: "fakeboard:a1", title: "Data Analyst", company: "Globex Example", url: "https://fakeboard.invalid/a1" });
const hidden = jobRow({ id: "fakeboard:c1", title: "Support Agent", company: "Confidential", url: "https://fakeboard.invalid/c1" });
const view: RadarView = { rows: [lead, second, other, hidden], sources: [{ ...sourceLine("fakeboard", "ok"), jobs: 4 }], fetchedAt: NOW - 86_400_000 };

const PLACEHOLDER = "placeholder-ai-key";
const POSTING_TEXT = "Must-haves\nPeople leadership: You have led a team of engineers for at least a year.";

const source = (slug: string, quote: string | undefined): Citation => ({ url: `https://news.example.invalid/${slug}`, title: `Report ${slug}`, ...(quote === undefined ? {} : { quote }) });
const answer = (label: string, citations: Citation[]): WebSearchResult => ({ text: `Finding: ${label}\nA report says so.`, citations });

function noDisputes(): WebSearchResult[] {
  return [answer("unknown", []), answer("unknown", []), answer("unknown", []), answer("unknown", [])];
}

/** Recorded results for an invented company: size, funding, layoffs, the employer rating (unknown unless given), then the four kinds of dispute. */
const recorded = (rating: WebSearchResult = answer("unknown", [])): WebSearchResult[] => [
  answer("50-250", [source("headcount", "Brightloom Example employs about 180 people.")]),
  answer("strained", [source("funding", "The company is still looking for a new investor.")]),
  answer("recent", [source("layoffs", "Brightloom Example cut 20 positions in spring 2026.")]),
  rating,
  // The four kinds of legal dispute: customers, employees, competitors, authorities. None found.
  ...noDisputes(),
];

const profile = parseProfile({
  schemaVersion: PROFILE_SCHEMA_VERSION,
  profileId: "research-tests",
  profileVersion: 1,
  master: {
    positions: [{ id: "pos-lead", title: "Team Lead", company: "Marblefield Example AG", start: "2021-03", achievements: [] }],
    skills: [],
    languages: [],
    education: [],
    certifications: [],
    contact: [],
  },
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

interface Options {
  searches?: readonly WebSearchResult[];
  provider?: AiProvider;
  task?: object;
  messages?: Messages;
  withKey?: boolean;
  withProfile?: boolean;
}

async function mount(options: Options = {}) {
  const { searches = recorded(), task, messages = en, withKey = true, withProfile = false } = options;
  const fake = fakeAiProvider({ searches: searches.length === 3 ? [...searches, answer("unknown", []), ...noDisputes()] : searches, structured: [verdict] });
  const provider = options.provider ?? fake.provider;
  window.history.replaceState(null, "", "/");
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ sort: { key: "title", direction: "asc" }, filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    ...(withKey ? { [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_KEY_VARS.anthropic]: PLACEHOLDER }) } : {}),
    ...(task ? { [AI_TASKS_STORAGE_KEY]: JSON.stringify({ research: task }) } : {}),
  });
  const profileStore = profileStoreOn(memoryDocumentStore());
  if (withProfile) await profileStore.save(profile);
  render(
    <App load={async () => view} messages={messages} storage={storage} markStore={memoryMarkStore()} {...(withProfile ? { profileStore } : {})} createAiProvider={() => provider} loadText={async () => POSTING_TEXT} plugins={[]} now={() => NOW} />,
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
const research = async (root: HTMLElement) => {
  act(() => button(root)!.click());
  await vi.waitFor(() => expect(root.querySelector(".research-signals")).not.toBeNull());
};
const queries = (fake: { requests: readonly object[] }) => fake.requests.map((request) => ("query" in request ? String(request.query) : ""));

describe("the employer research panel", () => {
  it("shows the cost estimate before the press, without a request, and the size as assumed while it is unknown", async () => {
    const { root, fake } = await mount();
    await openDetail(root, "Fleet Tools Lead");

    expect(button(root)?.textContent).toBe("Research employer");
    expect(root.querySelector("[data-part='research-estimate']")?.textContent).toMatch(/^Estimated cost: up to \$0\.\d+, within the limit of this task \(\$1\.00\)\.$/);
    expect(panel(root)?.querySelector(".research-size")?.textContent).toBe("The company size is unknown, so the weights for 50 to 250 employees are assumed.");
    expect(panel(root)?.textContent).toContain('sends the name "Brightloom Example GmbH"');
    expect(fake.requests).toHaveLength(0);
  });

  it("carries the notice about wrong or outdated results and public sources about the company only, before and after a research", async () => {
    const { root } = await mount();
    await openDetail(root, "Fleet Tools Lead");
    const notice = () => panel(root)?.querySelector(".research-notice")?.textContent;

    expect(notice()).toBe("Results can be wrong or outdated, so open the sources and check them. Only public sources about the company are used, never about individuals.");
    await research(root);
    expect(notice()).toBe(en.research.notice);
  });

  it("lists every signal with its source link, the quoted text and the retrieval date", async () => {
    const { root, fake } = await mount();
    await openDetail(root, "Fleet Tools Lead");

    await research(root);

    expect(fake.requests).toHaveLength(8);
    const signals = [...root.querySelectorAll<HTMLElement>(".research-signal")];
    expect(signals.map((item) => item.getAttribute("data-signal"))).toEqual(["size", "funding", "layoffs", "rating"]);
    const size = signals[0]!;
    expect(size.textContent).toContain("Company size");
    expect(size.textContent).toContain("50 to 250 employees");
    const link = size.querySelector<HTMLAnchorElement>("a")!;
    expect(link.getAttribute("href")).toBe("https://news.example.invalid/headcount");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(size.querySelector("q")?.textContent).toBe("Brightloom Example employs about 180 people.");
    expect(size.textContent).toContain("Retrieved 2026-12-12");
    expect(signals[1]!.querySelector("q")?.textContent).toBe("The company is still looking for a new investor.");
    expect(signals[2]!.textContent).toContain("Layoffs reported");
    expect(root.querySelector(".research-unknown")?.textContent).toBe("1 of 4 researched signals unknown");
    expect(panel(root)?.textContent).toContain("Researched on 2026-12-12.");
    // The size is known now: the assumption is no longer stated, and the button offers a new research.
    expect(panel(root)?.querySelector(".research-size")).toBeNull();
    expect(button(root)?.textContent).toBe("Research again");
  });

  it("shows a signal without a usable citation as unknown, with no link", async () => {
    const { root } = await mount({
      searches: [answer("50-250", []), answer("strained", [{ url: "", title: "Report", quote: "Money is short." }]), answer("recent", [source("layoffs", "")])],
    });
    await openDetail(root, "Fleet Tools Lead");

    await research(root);

    const signals = [...root.querySelectorAll<HTMLElement>(".research-signal")];
    expect(signals.map((item) => item.getAttribute("data-state"))).toEqual(["unknown", "unknown", "unknown", "unknown"]);
    expect(root.querySelector(".research-signals a")).toBeNull();
    expect(root.querySelector(".research-unknown")?.textContent).toBe("4 of 4 researched signals unknown");
    // No size with a citation: the class 50 to 250 stays marked as assumed.
    expect(panel(root)?.querySelector(".research-size")?.getAttribute("data-size")).toBe("assumed");
  });

  it("researches this one company only, and the result serves every posting of the company", async () => {
    const { root, fake } = await mount();
    await openDetail(root, "Fleet Tools Lead");
    await research(root);

    expect(queries(fake).every((query) => query.includes('"Brightloom Example GmbH"') && !query.includes("Globex"))).toBe(true);

    // Another posting of the same company (another spelling of its name) shows the result without a new request.
    act(() => root.querySelector<HTMLButtonElement>(".detail-bar button.plain")!.click());
    await vi.waitFor(() => expect(root.querySelector(".detail")).toBeNull());
    await openDetail(root, "Release Engineer");
    expect(root.querySelector(".research-signals")).not.toBeNull();
    expect(fake.requests).toHaveLength(8);

    // A posting of another company has no result, and opening it makes no request.
    act(() => root.querySelector<HTMLButtonElement>(".detail-bar button.plain")!.click());
    await vi.waitFor(() => expect(root.querySelector(".detail")).toBeNull());
    await openDetail(root, "Data Analyst");
    expect(root.querySelector(".research-signals")).toBeNull();
    expect(fake.requests).toHaveLength(8);
  });

  it("does not research a posting that names no company", async () => {
    const { root, fake } = await mount();
    await openDetail(root, "Support Agent");

    expect(button(root)).toBeNull();
    expect(panel(root)?.textContent).toContain("This posting names no company");
    expect(fake.requests).toHaveLength(0);
  });
});

describe("the cost guard of the research", () => {
  const dear = { provider: "anthropic", model: "claude-sonnet-5-5", enabled: true, costLimitUsd: 0.01 };

  it("asks before the call above the limit, and sends nothing until it is confirmed", async () => {
    const { root, fake } = await mount({ task: dear });
    await openDetail(root, "Fleet Tools Lead");
    expect(root.querySelector("[data-part='research-estimate']")?.getAttribute("data-status")).toBe("needs-confirmation");

    act(() => button(root)!.click());

    await vi.waitFor(() => expect(root.querySelector(".research-cost")).not.toBeNull());
    const ask = root.querySelector<HTMLElement>(".research-cost")!;
    expect(ask.textContent).toContain("above the limit of this task");
    expect(ask.textContent).toContain("Limit of this task: $0.01");
    expect(fake.requests).toHaveLength(0);

    act(() => ask.querySelector<HTMLButtonElement>("[data-choice='confirm']")!.click());
    await vi.waitFor(() => expect(root.querySelector(".research-signals")).not.toBeNull());
    expect(root.querySelector(".research-cost")).toBeNull();
    expect(fake.requests).toHaveLength(8);
  });

  it("makes no provider request when the question is declined", async () => {
    const { root, fake } = await mount({ task: dear });
    await openDetail(root, "Fleet Tools Lead");
    act(() => button(root)!.click());
    await vi.waitFor(() => expect(root.querySelector(".research-cost")).not.toBeNull());

    act(() => root.querySelector<HTMLButtonElement>(".research-cost [data-choice='decline']")!.click());

    expect(root.querySelector(".research-cost")).toBeNull();
    expect(root.querySelector(".research-signals")).toBeNull();
    expect(fake.requests).toHaveLength(0);
    expect(button(root)?.disabled).toBe(false);
  });
});

describe("a research that cannot run", () => {
  const unavailable = (root: HTMLElement) => panel(root)?.querySelector<HTMLElement>(".research-unavailable") ?? null;

  it("says up front, without a press, why a switched-off task cannot research, and sends nothing", async () => {
    const { root, fake } = await mount({ task: { provider: "anthropic", model: "claude-sonnet-5-5", enabled: false, costLimitUsd: 1 } });
    await openDetail(root, "Fleet Tools Lead");

    expect(unavailable(root)?.getAttribute("data-reason")).toBe("off");
    expect(unavailable(root)?.textContent).toContain("Employer research is unavailable: it is switched off.");
    expect(button(root)?.disabled).toBe(true);
    act(() => button(root)!.click());
    expect(fake.requests).toHaveLength(0);
    // Nothing is promised that cannot happen: no "sends" line and no estimate.
    expect(panel(root)?.textContent).not.toContain("sends the name");
    expect(panel(root)?.querySelector("[data-part='research-estimate']")).toBeNull();
  });

  it("says that research is unavailable with an Ollama-only preset, and why", async () => {
    const { root, fake } = await mount({ task: { provider: "ollama", model: "qwen3:14b", enabled: true, costLimitUsd: 1 } });
    await openDetail(root, "Fleet Tools Lead");

    expect(unavailable(root)?.getAttribute("data-reason")).toBe("missing-capability");
    expect(unavailable(root)?.textContent).toContain("Employer research is unavailable with Ollama: it has no web search");
    expect(button(root)?.disabled).toBe(true);
    expect(fake.requests).toHaveLength(0);
  });

  it("names the missing key as the reason, and offers the research again once a key is there", async () => {
    const { root, fake } = await mount({ withKey: false });
    await openDetail(root, "Fleet Tools Lead");

    expect(unavailable(root)?.getAttribute("data-reason")).toMatch(/^(no-key|not-set-up)$/);
    expect(unavailable(root)?.textContent).toMatch(/Employer research is unavailable: Anthropic (has no key in this visit|is not set up)/);
    expect(button(root)?.disabled).toBe(true);
    expect(fake.requests).toHaveLength(0);
  });

  it("shows no reason while the research can run", async () => {
    const { root } = await mount();
    await openDetail(root, "Fleet Tools Lead");

    expect(unavailable(root)).toBeNull();
    expect(button(root)?.disabled).toBe(false);
  });

  it("words the reason in German, with the notice", async () => {
    const { root } = await mount({ messages: de, task: { provider: "ollama", model: "qwen3:14b", enabled: true, costLimitUsd: 1 } });
    await openDetail(root, "Fleet Tools Lead");

    expect(unavailable(root)?.textContent).toContain("Die Arbeitgeber-Recherche ist mit Ollama nicht verfügbar");
    expect(panel(root)?.querySelector(".research-notice")?.textContent).toBe(de.research.notice);
  });

  it("shows a failure of the provider and keeps the result found earlier", async () => {
    let failing = false;
    const scripted = fakeAiProvider({ searches: recorded() });
    const provider: AiProvider = {
      ...scripted.provider,
      async searchWeb(request) {
        if (failing) throw new JobRadarError("RATE_LIMITED", "Rate limit reached, try again later");
        return scripted.provider.searchWeb!(request);
      },
    };
    const { root } = await mount({ provider });
    await openDetail(root, "Fleet Tools Lead");
    await research(root);
    const before = panel(root)?.querySelector(".research-result")?.textContent;

    failing = true;
    act(() => button(root)!.click());
    // A new research replaces the result, so the estimate is confirmed first.
    await vi.waitFor(() => expect(root.querySelector(".research-cost")).not.toBeNull());
    act(() => root.querySelector<HTMLButtonElement>(".research-cost [data-choice='confirm']")!.click());
    await vi.waitFor(() => expect(root.querySelector(".employer-research .problem")).not.toBeNull());

    expect(root.querySelector(".employer-research .problem")?.textContent).toBe("The research failed: Rate limit reached, try again later");
    expect(panel(root)?.querySelector(".research-result")?.textContent).toBe(before);
    expect(button(root)?.disabled).toBe(false);
  });

  it("shows a failure of the first research and no result", async () => {
    const provider: AiProvider = {
      id: "fake",
      capabilities: { structuredOutput: true, pdfInput: false, embeddings: false, webSearch: true },
      async searchWeb() {
        throw new JobRadarError("UNAUTHORIZED", "The API key is not accepted");
      },
    };
    const { root } = await mount({ provider });
    await openDetail(root, "Fleet Tools Lead");

    act(() => button(root)!.click());
    await vi.waitFor(() => expect(root.querySelector(".employer-research .problem")).not.toBeNull());

    expect(root.querySelector(".research-signals")).toBeNull();
    expect(panel(root)?.querySelector(".research-size")).not.toBeNull();
  });
});

describe("the research feeds the risk penalty", () => {
  it("takes the size class and the signals into the explanation, with a link to each source", async () => {
    const { root } = await mount({ withProfile: true, searches: [answer("under-50", [source("headcount", "Brightloom Example has 12 employees.")]), recorded()[1]!, recorded()[2]!] });
    await openDetail(root, "Fleet Tools Lead");
    await research(root);

    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>("button.explain-fit")?.disabled).toBe(false));
    act(() => root.querySelector<HTMLElement>("button.explain-fit")?.click());
    await vi.waitFor(() => expect(root.querySelector(".risk")).not.toBeNull());

    // Under 50 employees: funding.strained 15 + layoffs.recent 12 = 27 points; 80 × 0.73 = 58.4.
    expect(root.querySelector(".risk-figure[data-figure='penalty']")?.textContent).toBe("Risk penalty27 %");
    expect(root.querySelector(".risk-figure[data-figure='total']")?.textContent).toBe("Total score58");
    expect(root.querySelector(".risk-size")?.textContent).toBe("Weights for a company with under 50 employees.");
    expect(root.querySelector(".risk-unknown")?.textContent).toBe("3 of 6 signals unknown");
    const funding = root.querySelector<HTMLElement>(".risk-signal[data-signal='funding']")!;
    expect(funding.textContent).toContain("costs 15 points");
    expect(funding.querySelector("a")?.getAttribute("href")).toBe("https://news.example.invalid/funding");
  });

  it("keeps the class 50 to 250 marked as assumed when the research found no size", async () => {
    const { root } = await mount({ withProfile: true, searches: [answer("unknown", []), recorded()[1]!, recorded()[2]!] });
    await openDetail(root, "Fleet Tools Lead");
    await research(root);

    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>("button.explain-fit")?.disabled).toBe(false));
    act(() => root.querySelector<HTMLElement>("button.explain-fit")?.click());
    await vi.waitFor(() => expect(root.querySelector(".risk")).not.toBeNull());

    expect(root.querySelector(".risk-size")?.textContent).toContain("assumed");
    // 50 to 250: 12 + 10.
    expect(root.querySelector(".risk-figure[data-figure='penalty']")?.textContent).toBe("Risk penalty22 %");
  });
});

const lowRating = () => answer("low", [source("ratings-page", "Brightloom Example: overall rating 2.4 out of 5 on the rating page.")]);

describe("employer ratings, only where the search cites them", () => {
  it("shows a cited rating with its source, quoted text and retrieval date, and counts it as known", async () => {
    const { root, fake } = await mount({ searches: recorded(lowRating()) });
    await openDetail(root, "Fleet Tools Lead");
    await research(root);

    expect(fake.requests).toHaveLength(8);
    const rating = root.querySelector<HTMLElement>(".research-signal[data-signal='rating']")!;
    expect(rating.getAttribute("data-state")).toBe("known");
    expect(rating.textContent).toContain("Employer ratings");
    expect(rating.textContent).toContain("Low employer rating");
    expect(rating.querySelector("a")?.getAttribute("href")).toBe("https://news.example.invalid/ratings-page");
    expect(rating.querySelector("q")?.textContent).toBe("Brightloom Example: overall rating 2.4 out of 5 on the rating page.");
    expect(rating.textContent).toContain("Retrieved 2026-12-12");
    expect(root.querySelector(".research-unknown")?.textContent).toBe("0 of 4 researched signals unknown");
  });

  it("shows a rating the answer mentions without a citation as unknown, and the explanation counts it", async () => {
    const mentioned: WebSearchResult = { text: "Finding: low\nStaff are said to rate the company 2.1 out of 5.", citations: [] };
    const { root } = await mount({ withProfile: true, searches: recorded(mentioned) });
    await openDetail(root, "Fleet Tools Lead");
    await research(root);

    const rating = root.querySelector<HTMLElement>(".research-signal[data-signal='rating']")!;
    expect(rating.getAttribute("data-state")).toBe("unknown");
    expect(rating.querySelector("a")).toBeNull();
    expect(rating.textContent).toContain("answer named no usable source");

    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>("button.explain-fit")?.disabled).toBe(false));
    act(() => root.querySelector<HTMLElement>("button.explain-fit")?.click());
    await vi.waitFor(() => expect(root.querySelector(".risk")).not.toBeNull());
    expect(root.querySelector(".risk-signal[data-signal='rating']")?.getAttribute("data-state")).toBe("unknown");
    // Rating, legal and growth are unknown; the others are known.
    expect(root.querySelector(".risk-unknown")?.textContent).toBe("3 of 6 signals unknown");
    // 50 to 250: funding.strained 12 + layoffs.recent 10; the uncited low rating costs nothing.
    expect(root.querySelector(".risk-figure[data-figure='penalty']")?.textContent).toBe("Risk penalty22 %");
  });

  it("takes a cited low rating into the explanation with its points and its source", async () => {
    const { root } = await mount({ withProfile: true, searches: recorded(lowRating()) });
    await openDetail(root, "Fleet Tools Lead");
    await research(root);

    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>("button.explain-fit")?.disabled).toBe(false));
    act(() => root.querySelector<HTMLElement>("button.explain-fit")?.click());
    await vi.waitFor(() => expect(root.querySelector(".risk")).not.toBeNull());

    const line = root.querySelector<HTMLElement>(".risk-signal[data-signal='rating']")!;
    expect(line.textContent).toContain("costs 5 points");
    expect(line.querySelector("a")?.getAttribute("href")).toBe("https://news.example.invalid/ratings-page");
    // 50 to 250: funding.strained 12 + layoffs.recent 10 + rating.low 5.
    expect(root.querySelector(".risk-figure[data-figure='penalty']")?.textContent).toBe("Risk penalty27 %");
    expect(root.querySelector(".risk-unknown")?.textContent).toBe("2 of 6 signals unknown");
  });

  it("is shown in German", async () => {
    const { root } = await mount({ messages: de, searches: recorded(lowRating()) });
    await openDetail(root, "Fleet Tools Lead");
    await research(root);

    const rating = root.querySelector<HTMLElement>(".research-signal[data-signal='rating']")!;
    expect(rating.textContent).toContain("Arbeitgeberbewertungen");
    expect(rating.textContent).toContain("Niedrige Arbeitgeberbewertung");
  });
});

/** One dispute of each kind with its own source, then none cited for a second company: size 50 to 250 as recorded. */
const eachKind = (): WebSearchResult[] => [
  answer("dispute", [source("customer-suit", "Brightloom Example is a defendant in a suit brought by customers.")]),
  answer("dispute", [source("labour-court", "Former employees sued Brightloom Example at a labour court.")]),
  answer("dispute", [source("patent", "A competitor filed a patent claim against Brightloom Example.")]),
  answer("dispute", [source("regulator", "A data-protection authority opened a proceeding against Brightloom Example.")]),
];

describe("legal disputes by kind", () => {
  it("lists each kind of dispute with its source, quoted text and retrieval date, and counts the unknown ones", async () => {
    const answers = eachKind();
    answers[1] = answer("dispute", []);
    answers[2] = answer("none", [source("competitors", "No proceedings between Brightloom Example and competitors are known.")]);
    const { root, fake } = await mount({ searches: [...recorded().slice(0, 4), ...answers] });
    await openDetail(root, "Fleet Tools Lead");
    await research(root);

    expect(fake.requests).toHaveLength(8);
    const items = [...root.querySelectorAll<HTMLElement>(".research-dispute")];
    expect(items.map((item) => [item.getAttribute("data-kind"), item.getAttribute("data-state"), item.getAttribute("data-finding")])).toEqual([
      ["customers", "known", "dispute"],
      ["employees", "unknown", null],
      ["competitors", "known", "none"],
      ["authorities", "known", "dispute"],
    ]);
    expect(items[0]?.textContent).toContain("With customers");
    expect(items[0]?.textContent).toContain("Dispute reported");
    expect(items[0]?.querySelector("a")?.getAttribute("href")).toBe("https://news.example.invalid/customer-suit");
    expect(items[0]?.textContent).toContain("Brightloom Example is a defendant in a suit brought by customers.");
    expect(items[0]?.textContent).toContain("Retrieved 2026-12-12");
    // A dispute without a source is dropped to unknown, with no link.
    expect(items[1]?.querySelector("a")).toBeNull();
    expect(items[1]?.textContent).toContain("Dropped: the answer named no usable source");
    expect(items[2]?.textContent).toContain("No dispute reported");
    expect(root.querySelector("[data-part='research-disputes-unknown']")?.textContent).toBe("1 of 4 kinds of dispute unknown");
    expect(panel(root)?.textContent).toContain("never individuals");
  });

  it("asks one question per kind of dispute about the company only", async () => {
    const { root, fake } = await mount();
    await openDetail(root, "Fleet Tools Lead");
    await research(root);

    const asked = queries(fake).slice(4);
    expect(asked).toHaveLength(4);
    for (const query of asked) expect(query).toContain('"Brightloom Example GmbH"');
  });

  it("shows kind and source of each dispute in the explanation, with the points of the size class and the calculation", async () => {
    const { root } = await mount({ withProfile: true, searches: [...recorded().slice(0, 4), ...eachKind()].map((item, index) => (index === 1 || index === 2 ? answer("unknown", []) : item)) });
    await openDetail(root, "Fleet Tools Lead");
    await research(root);

    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>("button.explain-fit")?.disabled).toBe(false));
    act(() => root.querySelector<HTMLElement>("button.explain-fit")?.click());
    await vi.waitFor(() => expect(root.querySelector(".risk")).not.toBeNull());

    // 50 to 250 employees: customers 8 + employees 10 + competitors 5 + authorities 10 = 33, capped at 30.
    expect(root.querySelector(".risk-figure[data-figure='penalty']")?.textContent).toBe("Risk penalty30 %");
    const legal = root.querySelector<HTMLElement>(".risk-signal[data-signal='legal']")!;
    expect([...legal.querySelectorAll<HTMLElement>(".risk-dispute")].map((item) => item.getAttribute("data-kind"))).toEqual(["customers", "employees", "competitors", "authorities"]);
    const [customers, , , authorities] = [...legal.querySelectorAll<HTMLElement>(".risk-dispute")];
    expect(customers?.textContent).toContain("Dispute with customers (costs 8 points)");
    expect(customers?.querySelector("a")?.getAttribute("href")).toBe("https://news.example.invalid/customer-suit");
    expect(authorities?.textContent).toContain("Dispute with authorities (costs 10 points)");
    expect(authorities?.querySelector("a")?.getAttribute("href")).toBe("https://news.example.invalid/regulator");
    expect(root.querySelector(".risk-unknown")?.textContent).toBe("4 of 6 signals unknown");
    expect(root.querySelector(".risk-calculation")?.textContent).toContain("the same dispute costs fewer points at a larger company");
    // The calculation text lists each dispute with its kind, points and source too.
    const worked = [...root.querySelectorAll<HTMLElement>(".risk-calculation-dispute")];
    expect(worked.map((item) => item.getAttribute("data-kind"))).toEqual(["customers", "employees", "competitors", "authorities"]);
    expect(worked[3]?.textContent).toContain("Dispute with authorities (costs 10 points)");
    expect(worked[3]?.querySelector("a")?.getAttribute("href")).toBe("https://news.example.invalid/regulator");
    expect(root.querySelector(".risk-calculation")?.textContent).toContain("at a company with 50 to 250 employees");
  });

  it("costs fewer points for the same dispute at a larger company", async () => {
    const { root } = await mount({
      withProfile: true,
      searches: [answer("over-1000", [source("headcount", "Brightloom Example has 4,000 employees.")]), answer("unknown", []), answer("unknown", []), answer("unknown", []), eachKind()[0]!, answer("unknown", []), answer("unknown", []), answer("unknown", [])],
    });
    await openDetail(root, "Fleet Tools Lead");
    await research(root);

    await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>("button.explain-fit")?.disabled).toBe(false));
    act(() => root.querySelector<HTMLElement>("button.explain-fit")?.click());
    await vi.waitFor(() => expect(root.querySelector(".risk")).not.toBeNull());

    // Over 1000 employees: legal.customers 3 points (8 at 50 to 250).
    expect(root.querySelector(".risk-dispute[data-kind='customers']")?.textContent).toContain("costs 3 points");
    expect(root.querySelector(".risk-figure[data-figure='penalty']")?.textContent).toBe("Risk penalty3 %");
  });

  it("is shown in German", async () => {
    const { root } = await mount({ messages: de, searches: [...recorded().slice(0, 4), ...eachKind()] });
    await openDetail(root, "Fleet Tools Lead");
    await research(root);

    const first = root.querySelector<HTMLElement>(".research-dispute[data-kind='customers']")!;
    expect(first.textContent).toContain("Mit Kunden");
    expect(first.textContent).toContain("Rechtsstreit gemeldet");
    expect(root.querySelector(".research-disputes h4")?.textContent).toBe("Rechtsstreitigkeiten");
  });
});

describe("in German", () => {
  it("shows the panel, the signals and the failure in German", async () => {
    const { root } = await mount({ messages: de });
    await openDetail(root, "Fleet Tools Lead");

    expect(button(root)?.textContent).toBe("Arbeitgeber recherchieren");
    expect(panel(root)?.querySelector(".research-size")?.textContent).toContain("Die Firmengröße ist unbekannt");
    await research(root);
    expect(root.querySelector(".research-signal[data-signal='size']")?.textContent).toContain("50 bis 250 Beschäftigte");
    expect(root.querySelector(".research-signal[data-signal='size']")?.textContent).toContain("Abgerufen am 2026-12-12");
  });
});

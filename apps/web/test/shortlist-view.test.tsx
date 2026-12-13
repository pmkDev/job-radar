// @vitest-environment happy-dom
import {
  defaultAiTaskSettings,
  fakeAiProvider,
  JobRadarError,
  jobSummary,
  labelOfScore,
  memoryDocumentStore,
  shortlistStoreOn,
  type AiProvider,
  type AiProviderId,
  type AiTaskSettings,
  type JobSummary,
  type ProfileMaster,
  type ProfileVariant,
  type ShortlistStore,
} from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { browserModel, type BrowserModel } from "../src/browser-embedder.js";
import { ShortlistView, type ShortlistActions } from "../src/components/ShortlistView.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";

/** Invented data only. */
const jobs: JobSummary[] = [
  jobSummary({ source: "fakeboard", nativeId: "a1", company: "Quillfeather Example GmbH", title: "Backend Engineer", url: "https://fakeboard.invalid/a1", locations: ["Berlin"], workModel: "Remote" }),
  jobSummary({ source: "fakeboard", nativeId: "a2", company: "Marblefield Example AG", title: "Line Cook", url: "https://fakeboard.invalid/a2", locations: ["Vienna"], workModel: "Remote" }),
  jobSummary({ source: "fakeboard", nativeId: "a3", company: "Quillfeather Example GmbH", title: "Backend Engineer Rust", url: "https://fakeboard.invalid/a3", locations: ["Berlin"], workModel: "Remote" }),
];

const master: ProfileMaster = { positions: [], skills: [{ id: "skill-1", name: "Rust", years: 4 }], languages: [], education: [], certifications: [], contact: [] };
const variant: ProfileVariant = { id: "backend", label: "Backend", targetRole: "Backend Engineer", rolePresets: [], skillWeights: [{ skill: "Rust", weight: 5 }], conditions: {}, factIds: ["skill-1"] };
const other: ProfileVariant = { ...variant, id: "cook", label: "Cook", targetRole: "Line Cook" };

const answer = (...scores: number[]): string => JSON.stringify({ results: scores.map((score, index) => ({ posting: index + 1, score, label: labelOfScore(score) })) });

const settingsWith = (change: (settings: AiTaskSettings) => AiTaskSettings = (settings) => settings): AiTaskSettings => change(defaultAiTaskSettings());
const withoutEmbeddings = (settings: AiTaskSettings): AiTaskSettings => ({ ...settings, embedding: { ...settings.embedding, enabled: false } });
const CONFIGURED: ReadonlySet<AiProviderId> = new Set(["browser", "anthropic", "ollama"]);

let container: HTMLElement | undefined;

function show(actions: Partial<ShortlistActions> & { variant?: ProfileVariant; messages?: Messages; size?: number }): HTMLElement {
  const { variant: shown = variant, messages = en, size, ...rest } = actions;
  const full: ShortlistActions = { jobs, postings: new Map(), onOpen: () => undefined, master, profileVersion: 1, settings: withoutEmbeddings(settingsWith()), configured: CONFIGURED, providerFor: () => undefined, ...rest };
  if (container) render(null, container);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  render(<ShortlistView key={shown.id} variant={shown} messages={messages} actions={full} {...(size === undefined ? {} : { size })} />, container);
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

const computeButton = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('button[data-action="compute-shortlist"]')!;
const cancelButton = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('button[data-action="cancel-shortlist"]');
const rows = (root: HTMLElement) => [...root.querySelectorAll("tbody tr")].map((row) => ({ title: row.querySelector(".title")?.textContent ?? "", score: Number(row.querySelector('[data-part="score"]')?.textContent), label: row.querySelector('[data-part="label"]')?.textContent }));
const press = (button: HTMLElement) => act(() => button.click());
/** Waits until the view has read what is kept and offers the button. */
const ready = (root: HTMLElement) => vi.waitFor(() => expect(computeButton(root).disabled).toBe(false));
const stages = (root: HTMLElement) => Object.fromEntries([...root.querySelectorAll<HTMLElement>("[data-stage]")].map((item) => [item.dataset["stage"], item.dataset["status"]]));

function reranking(scores: number[]) {
  const fake = fakeAiProvider({ structured: [answer(...scores)] });
  return { fake, providerFor: (): AiProvider => fake.provider };
}

describe.each([
  ["English", en],
  ["German", de],
] as const)("the shortlist view in %s", (_language, messages) => {
  it("runs nothing on its own: it offers the button and an empty state", async () => {
    const embed = vi.fn();
    const { fake, providerFor } = reranking([50, 50, 50]);
    const root = show({ messages, providerFor, settings: settingsWith(), browserModel: browserModel({ download: async () => new Map(), createRuntime: async () => ({ embed }) }) });
    await act(async () => undefined);
    expect(computeButton(root).textContent).toBe(messages.shortlist.compute);
    expect(computeButton(root).disabled).toBe(false);
    expect(root.querySelector('[data-part="empty"]')?.textContent).toBe(messages.shortlist.empty);
    expect(root.querySelector("table")).toBeNull();
    expect(root.querySelector('[data-part="progress"]')).toBeNull();
    expect(fake.requests).toEqual([]);
    expect(embed).not.toHaveBeenCalled();
  });

  it("shows the finished list with score and label, best first, without an explanation, and keeps it", async () => {
    const store = shortlistStoreOn(memoryDocumentStore());
    // The answers follow the ranking of the keyword stage: the two backend postings first.
    const { providerFor } = reranking([80, 95, 10]);
    const root = show({ messages, store, providerFor, settings: settingsWith(withoutEmbeddings) });
    await ready(root);
    press(computeButton(root));
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(3));
    const listed = rows(root);
    expect(listed.map(({ score }) => score)).toEqual([95, 80, 10]);
    expect(listed.map(({ label }) => label)).toEqual([messages.shortlist.labels.strong, messages.shortlist.labels.strong, messages.shortlist.labels.weak]);
    expect(listed[2]?.title).toContain("Line Cook");
    expect(root.querySelector('[data-part="rank-only"]')).toBeNull();
    // One row is a rank, a score, a label and the posting: no explanation column.
    expect([...root.querySelectorAll("thead th")].map((heading) => heading.textContent)).toEqual([messages.shortlist.columns.rank, messages.shortlist.columns.score, messages.shortlist.columns.label, messages.shortlist.columns.total, messages.shortlist.columns.posting, messages.shortlist.columns.link]);
    await vi.waitFor(async () => expect((await store.get("backend"))?.entries).toHaveLength(3));
  });

  it("shows the progress of every stage while the run goes on", async () => {
    let release: ((value: string) => void) | undefined;
    const fake = fakeAiProvider({ structured: [answer(80, 95, 10)] });
    const slow: AiProvider = { ...fake.provider, generateStructured: (request) => new Promise((resolve) => (release = (text) => resolve({ text }))).then(() => fake.provider.generateStructured!(request)) };
    const root = show({ messages, providerFor: () => slow, settings: settingsWith(withoutEmbeddings) });
    press(computeButton(root));
    await vi.waitFor(() => expect(stages(root)["reranked"]).toBe("running"));
    expect(stages(root)).toEqual({ "hard-filters": "done", "full-text": "skipped", bm25: "done", dense: "skipped", fused: "done", reranked: "running" });
    expect(root.querySelector('[data-part="progress"]')?.getAttribute("aria-label")).toBe(messages.shortlist.progressLabel);
    expect(computeButton(root).disabled).toBe(true);
    release?.("");
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(3));
    expect(root.querySelector('[data-part="progress"]')).toBeNull();
  });

  it("says when the scores follow the rank because no reranker was used", async () => {
    const root = show({ messages, settings: settingsWith(withoutEmbeddings) });
    press(computeButton(root));
    await vi.waitFor(() => expect(root.querySelector('[data-part="rank-only"]')).not.toBeNull());
    expect(root.querySelector('[data-part="rank-only"]')?.textContent).toContain(messages.shortlist.rankOnlyReasons["no-reranker"]);
    expect(rows(root)[0]?.score).toBe(100);
  });

  it("flags a posting without its full text instead of hiding it", async () => {
    const many = Array.from({ length: 53 }, (_, index) => jobSummary({ source: "fakeboard", nativeId: `m${index}`, company: "Quillfeather Example GmbH", title: `Backend Engineer ${index}`, url: `https://fakeboard.invalid/m${index}`, locations: ["Berlin"], workModel: "Remote" }));
    const root = show({ messages, jobs: many, size: 60, loadText: async () => "Backend engineer text", settings: settingsWith(withoutEmbeddings) });
    press(computeButton(root));
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(53));
    expect(root.querySelectorAll('[data-part="text-missing"]')).toHaveLength(3);
    expect(root.querySelector('[data-part="text-missing"]')?.textContent).toBe(messages.shortlist.textMissing);
  });

  it("marks a posting whose salary stayed unknown, in English and German", async () => {
    const salaried: ProfileVariant = { ...variant, conditions: { minimumSalary: { amount: 80000, currency: "EUR", period: "year" } } };
    for (const [text, language] of [[en, "unknown: salary"], [de, "unbekannt: Gehalt"]] as const) {
      const root = show({ messages: text, variant: salaried, settings: settingsWith(withoutEmbeddings) });
      press(computeButton(root));
      await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(3));
      const marks = root.querySelectorAll('[data-part="unknown-conditions"]');
      expect(marks).toHaveLength(3);
      expect(marks[0]?.textContent).toBe(language);
    }
  });

  it("shows the download step instead of failing while the browser model is not downloaded, and runs once it is ready", async () => {
    const embedded: string[][] = [];
    let release: (() => void) | undefined;
    const model: BrowserModel = browserModel({
      download: () => new Promise((resolve) => (release = () => resolve(new Map()))),
      createRuntime: async () => ({
        embed: async (texts) => {
          embedded.push([...texts]);
          return texts.map((text) => [text.toLowerCase().includes("backend") ? 1 : 0, 1]);
        },
      }),
    });
    const root = show({ messages, browserModel: model, settings: settingsWith() });
    press(computeButton(root));
    await vi.waitFor(() => expect(root.querySelector('[data-part="needs-model"]')).not.toBeNull());
    expect(root.querySelector('[data-part="failed"]')).toBeNull();
    expect(root.querySelector('[data-part="needs-model"]')?.textContent).toContain(messages.shortlist.needsModel.title);
    expect(embedded).toEqual([]);
    expect(root.querySelector("table")).toBeNull();
    // Only the user starts the download.
    expect(model.state().status).toBe("idle");
    press(root.querySelector<HTMLButtonElement>('button[data-action="download-model"]')!);
    await vi.waitFor(() => expect(model.state().status).toBe("downloading"));
    release?.();
    await vi.waitFor(() => expect(model.state().status).toBe("ready"));
    press(computeButton(root));
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(3));
    expect(embedded.length).toBeGreaterThan(0);
  });

  it("reports a stage error with its typed message and leaves the previous shortlist intact", async () => {
    const store = shortlistStoreOn(memoryDocumentStore());
    const first = show({ messages, store, settings: settingsWith(withoutEmbeddings) });
    await ready(first);
    press(computeButton(first));
    await vi.waitFor(() => expect(first.querySelectorAll("tbody tr")).toHaveLength(3));
    const before = rows(first);
    const broken: AiProvider = { ...fakeAiProvider().provider, id: "ollama", embed: async () => Promise.reject(new JobRadarError("NETWORK", "Ollama did not answer")) };
    const root = show({ messages, store, providerFor: () => broken, settings: settingsWith((settings) => ({ ...settings, embedding: { ...settings.embedding, provider: "ollama", model: "embed-model-1" } })) });
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(3));
    await ready(root);
    press(computeButton(root));
    await vi.waitFor(() => expect(root.querySelector('[data-part="failed"]')).not.toBeNull());
    const failure = root.querySelector('[data-part="failed"]')!;
    expect(failure.getAttribute("data-code")).toBe("NETWORK");
    expect(failure.getAttribute("data-stage")).toBe("dense");
    expect(failure.textContent).toContain("Ollama did not answer");
    expect(failure.textContent).toContain(messages.shortlist.stages.dense);
    expect(rows(root)).toEqual(before);
  });

  it("cancels the run and leaves the previous shortlist intact", async () => {
    const store = shortlistStoreOn(memoryDocumentStore());
    const first = show({ messages, store, settings: settingsWith(withoutEmbeddings) });
    await ready(first);
    press(computeButton(first));
    await vi.waitFor(() => expect(first.querySelectorAll("tbody tr")).toHaveLength(3));
    const before = rows(first);
    const pending: AiProvider = { ...fakeAiProvider().provider, generateStructured: () => new Promise(() => undefined) };
    const root = show({ messages, store, providerFor: () => pending, settings: settingsWith(withoutEmbeddings) });
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(3));
    await ready(root);
    press(computeButton(root));
    await vi.waitFor(() => expect(cancelButton(root)).not.toBeNull());
    await vi.waitFor(() => expect(stages(root)["reranked"]).toBe("running"));
    press(cancelButton(root)!);
    await vi.waitFor(() => expect(root.querySelector('[data-part="cancelled"]')?.textContent).toBe(messages.shortlist.cancelled));
    expect(cancelButton(root)).toBeNull();
    expect(computeButton(root).disabled).toBe(false);
    expect(rows(root)).toEqual(before);
    expect((await store.get("backend"))?.entries).toHaveLength(3);
  });

  it("asks before reranking when the estimate is above the limit, and falls back to the rank when declined", async () => {
    const { fake, providerFor } = reranking([80, 95, 10]);
    const root = show({ messages, providerFor, settings: settingsWith((settings) => withoutEmbeddings({ ...settings, reranking: { ...settings.reranking, costLimitUsd: 0.000001 } })) });
    press(computeButton(root));
    await vi.waitFor(() => expect(root.querySelector(".rerank-confirmation")).not.toBeNull());
    press(root.querySelector<HTMLButtonElement>('[data-choice="decline"]')!);
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(3));
    expect(fake.requests).toEqual([]);
    expect(root.querySelector('[data-part="rank-only"]')?.textContent).toContain(messages.shortlist.rankOnlyReasons.declined);
  });

  it("reranks when the user confirms the estimate", async () => {
    const { fake, providerFor } = reranking([80, 95, 10]);
    const root = show({ messages, providerFor, settings: settingsWith((settings) => withoutEmbeddings({ ...settings, reranking: { ...settings.reranking, costLimitUsd: 0.000001 } })) });
    press(computeButton(root));
    await vi.waitFor(() => expect(root.querySelector(".rerank-confirmation")).not.toBeNull());
    press(root.querySelector<HTMLButtonElement>('[data-choice="confirm"]')!);
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(3));
    expect(fake.requests).toHaveLength(1);
    expect(root.querySelector('[data-part="rank-only"]')).toBeNull();
  });

  describe("the embedding task on Gemini", () => {
    /** A provider that embeds every text as the same vector and records what it was asked; no request leaves the test. */
    const embeddingProvider = () => {
      const asked: string[][] = [];
      const provider: AiProvider = { id: "gemini", capabilities: { structuredOutput: false, pdfInput: false, embeddings: true, webSearch: false }, embed: async ({ texts }) => (asked.push([...texts]), { vectors: texts.map(() => [1, 0]) }) };
      return { asked, providerFor: (id: string) => (id === "gemini" ? provider : undefined) };
    };
    const onGemini = (limit: number, model = "gemini-embedding-2") => settingsWith((settings) => ({ ...settings, embedding: { provider: "gemini", model, enabled: true, costLimitUsd: limit } }));
    const configured: ReadonlySet<AiProviderId> = new Set(["browser", "gemini"]);

    it("embeds without asking when the estimate is within the limit", async () => {
      const { asked, providerFor } = embeddingProvider();
      const root = show({ messages, providerFor, configured, settings: onGemini(10) });
      press(computeButton(root));
      await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(3));
      expect(root.querySelector(".embedding-confirmation")).toBeNull();
      expect(asked.length).toBeGreaterThan(0);
    });

    it("asks before the first embedding request when the estimate is above the limit, and embeds when confirmed", async () => {
      const { asked, providerFor } = embeddingProvider();
      const root = show({ messages, providerFor, configured, settings: onGemini(0) });
      press(computeButton(root));
      await vi.waitFor(() => expect(root.querySelector(".embedding-confirmation")).not.toBeNull());
      expect(asked).toEqual([]);
      expect(root.querySelector(".embedding-confirmation h3")?.textContent).toBe(messages.embeddingConfirmation.title);
      expect(root.querySelector('[data-part="limit"]')?.textContent).toBe(messages.embeddingConfirmation.limit(messages.usd(0)));
      press(root.querySelector<HTMLButtonElement>('[data-choice="confirm"]')!);
      await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(3));
      expect(asked.length).toBeGreaterThan(0);
      expect(root.querySelector('[data-part="embedding-declined"]')).toBeNull();
    });

    it("sends nothing and ranks by keywords alone when the question is declined, and says so", async () => {
      const { asked, providerFor } = embeddingProvider();
      const root = show({ messages, providerFor, configured, settings: onGemini(0) });
      press(computeButton(root));
      await vi.waitFor(() => expect(root.querySelector(".embedding-confirmation")).not.toBeNull());
      press(root.querySelector<HTMLButtonElement>('[data-choice="decline"]')!);
      await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(3));
      expect(asked).toEqual([]);
      expect(root.querySelector('[data-part="embedding-declined"]')?.textContent).toBe(messages.shortlist.embeddingDeclined);
    });

    it("asks for a model without a known price", async () => {
      const { asked, providerFor } = embeddingProvider();
      const root = show({ messages, providerFor, configured, settings: onGemini(10, "invented-embedding-model") });
      press(computeButton(root));
      await vi.waitFor(() => expect(root.querySelector(".embedding-confirmation")).not.toBeNull());
      expect(root.querySelector('[data-part="estimate"]')?.textContent).toBe(messages.embeddingConfirmation.estimateUnknown);
      expect(asked).toEqual([]);
    });
  });

  it("keeps a separate shortlist per variant and never shows a mix", async () => {
    const store: ShortlistStore = shortlistStoreOn(memoryDocumentStore());
    const backend = show({ messages, store, settings: settingsWith(withoutEmbeddings) });
    await ready(backend);
    press(computeButton(backend));
    await vi.waitFor(() => expect(backend.querySelectorAll("tbody tr")).toHaveLength(3));
    const cook = show({ messages, store, variant: other, settings: settingsWith(withoutEmbeddings) });
    await vi.waitFor(() => expect(cook.querySelector('[data-part="empty"]')).not.toBeNull());
    expect(cook.querySelector("table")).toBeNull();
    const again = show({ messages, store, settings: settingsWith(withoutEmbeddings) });
    await vi.waitFor(() => expect(again.querySelectorAll("tbody tr")).toHaveLength(3));
    expect(again.querySelector("h2")?.textContent).toBe(messages.shortlist.heading("Backend"));
  });

  it("explains when there is nothing to rank", async () => {
    const root = show({ messages, jobs: [] });
    await act(async () => undefined);
    expect(computeButton(root).disabled).toBe(true);
    expect(root.querySelector('[data-part="no-postings"]')?.textContent).toBe(messages.shortlist.noPostings);
  });
});

describe("the shortlist view without embeddings", () => {
  it("says that the ranking relies on keyword search alone", async () => {
    const root = show({ settings: settingsWith(withoutEmbeddings) });
    await act(async () => undefined);
    expect(root.querySelector('[data-part="embedding-off"]')?.textContent).toBe(en.shortlist.embeddingOff);
  });
});

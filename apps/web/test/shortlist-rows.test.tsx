// @vitest-environment happy-dom
import { defaultAiTaskSettings, jobSummary, labelOfScore, labelStoreOn, memoryDocumentStore, memoryRerankCache, memoryVectorStore, parseProfile, PROFILE_SCHEMA_VERSION, SHORTLIST_SCHEMA_VERSION, type LabelStore, type Profile, type ProfileVariant, type RunResult, type Shortlist } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { AI_TASKS_STORAGE_KEY } from "../src/ai-task-settings.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { indexedDbProfileStore, indexedDbShortlistStore } from "../src/indexeddb-profile-store.js";
import { radarView } from "../src/radar.js";
import { loadShortlistSize, MAX_SHORTLIST_SIZE, parseShortlistSize, SHORTLIST_SIZE_STORAGE_KEY } from "../src/shortlist-size.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import "./support/reset-address.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const plugins = [fakeBoard("fakeboard", "Fake Board")];

/** Invented jobs. The job list sorts by title, the shortlist of the cook variant starts with the line cook. */
const result: RunResult = {
  jobs: [
    jobSummary({ source: "fakeboard", nativeId: "a1", company: "Quillfeather Example GmbH", title: "Backend Engineer", url: "https://fakeboard.invalid/a1", locations: ["Berlin"], workModel: "Remote" }),
    jobSummary({ source: "fakeboard", nativeId: "b1", company: "Marblefield Example AG", title: "Line Cook", url: "https://fakeboard.invalid/b1", locations: ["Vienna"], workModel: "Remote" }),
    jobSummary({ source: "fakeboard", nativeId: "c1", company: "Quillfeather Example GmbH", title: "Backend Engineer Rust", url: "https://fakeboard.invalid/c1", locations: ["Berlin"], workModel: "Remote" }),
  ],
  sources: [],
};

const variant = (id: string, label: string, targetRole: string): ProfileVariant => ({ id, label, targetRole, rolePresets: [], skillWeights: [], conditions: {}, factIds: [] });

const profile: Profile = parseProfile({
  schemaVersion: PROFILE_SCHEMA_VERSION,
  profileId: "shortlist-rows-tests",
  profileVersion: 1,
  master: { positions: [], skills: [], languages: [], education: [], certifications: [], contact: [] },
  variants: [variant("backend", "Backend", "Backend Engineer"), variant("cook", "Cook", "Line Cook")],
});

let container: HTMLElement | undefined;

// The embedding task is off and the reranking task has no provider, so a run is local and deterministic.
const settings = (extra: Record<string, string> = {}) => {
  const tasks = defaultAiTaskSettings();
  return memoryStorage({
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    [VIEW_STORAGE_KEY]: JSON.stringify({ sort: { key: "title", direction: "asc" }, filters: { region: "" } }),
    [AI_TASKS_STORAGE_KEY]: JSON.stringify({ ...tasks, embedding: { ...tasks.embedding, enabled: false } }),
    ...extra,
  });
};

interface Mounted {
  root: HTMLElement;
  labelStore: LabelStore;
  storage: ReturnType<typeof memoryStorage>;
}

async function mount(factory: IDBFactory, options: { messages?: Messages; labelStore?: LabelStore; storage?: ReturnType<typeof memoryStorage> } = {}): Promise<Mounted> {
  const { messages = en, labelStore = labelStoreOn(memoryDocumentStore()), storage = settings() } = options;
  const store = indexedDbProfileStore(factory);
  if (!(await store.load())) await store.save(profile);
  window.history.replaceState(null, "", "/");
  if (container) render(null, container);
  container?.remove();
  container = document.createElement("div");
  document.body.append(container);
  render(
    <App load={async () => radarView(plugins, result)} messages={messages} storage={storage} markStore={memoryMarkStore()} labelStore={labelStore} loadText={async (id) => `Full text of ${id}`} plugins={plugins} profileStore={store} shortlistStore={indexedDbShortlistStore(factory)} vectorStore={memoryVectorStore()} rerankCache={memoryRerankCache()} now={() => Date.UTC(2026, 11, 13, 12)} />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelectorAll("tbody tr").length).toBeGreaterThan(0));
  await vi.waitFor(() => expect(container?.querySelector("[data-variant]")).not.toBeNull());
  return { root: container, labelStore, storage };
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

const click = (button: HTMLElement) => act(() => button.click());
const nav = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('.sidebar [data-nav="shortlist"]')!;
const variantButton = (root: HTMLElement, id: string) => root.querySelector<HTMLButtonElement>(`.sidebar [data-variant="${id}"]`)!;
const titles = (root: HTMLElement) => [...root.querySelectorAll(".shortlist tbody tr")].map((row) => row.querySelector(".title .link")?.textContent ?? row.querySelector(".title span")?.textContent ?? "");
const sizeInput = (root: HTMLElement) => root.querySelector<HTMLInputElement>('[data-part="size"] input')!;
const rowOf = (root: HTMLElement, title: string) => {
  const row = [...root.querySelectorAll<HTMLElement>(".shortlist tbody tr")].find((item) => item.querySelector(".title .link")?.textContent === title);
  if (!row) throw new Error(`No shortlist row for ${title}`);
  return row;
};
const type = (input: HTMLInputElement, value: string) =>
  act(() => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

/** Opens the shortlist of a variant and computes it. */
async function shortlistOf(factory: IDBFactory, id: string, options: Parameters<typeof mount>[1] = {}): Promise<Mounted> {
  const mounted = await mount(factory, options);
  const { root } = mounted;
  click(variantButton(root, id));
  click(nav(root));
  await vi.waitFor(() => expect(root.querySelector<HTMLButtonElement>('[data-action="compute-shortlist"]')?.disabled).toBe(false));
  if (root.querySelectorAll(".shortlist tbody tr").length === 0) {
    click(root.querySelector<HTMLButtonElement>('[data-action="compute-shortlist"]')!);
    await vi.waitFor(() => expect(root.querySelectorAll(".shortlist tbody tr").length).toBeGreaterThan(0));
  }
  return mounted;
}

describe.each([
  ["English", en],
  ["German", de],
] as const)("the shortlist length in %s", (_language, messages) => {
  it("shows the default length, applies a new one at once without a new run, and keeps it", async () => {
    const factory = new IDBFactory();
    const { root, storage } = await shortlistOf(factory, "backend", { messages });
    expect(sizeInput(root).value).toBe("50");
    expect(titles(root)).toHaveLength(3);

    type(sizeInput(root), "2");
    await vi.waitFor(() => expect(titles(root)).toHaveLength(2));
    expect(storage.values.get(SHORTLIST_SIZE_STORAGE_KEY)).toBe("2");
    expect(root.querySelector('[data-part="size-problem"]')).toBeNull();

    // A longer list again: the run kept more than was shown, so nothing is computed.
    type(sizeInput(root), "3");
    await vi.waitFor(() => expect(titles(root)).toHaveLength(3));
    type(sizeInput(root), "1");
    await vi.waitFor(() => expect(titles(root)).toHaveLength(1));
    expect(root.querySelector('[data-part="progress"]')).toBeNull();
    expect(root.querySelector('[data-action="compute-shortlist"]')?.textContent).toBe(messages.shortlist.computeAgain);

    // The next visit shows the saved length on the stored list.
    const next = await mount(factory, { messages, storage });
    click(variantButton(next.root, "backend"));
    click(nav(next.root));
    await vi.waitFor(() => expect(titles(next.root)).toHaveLength(1));
    expect(sizeInput(next.root).value).toBe("1");
  });

  it.each([
    ["", "empty"],
    ["0", "range"],
    ["-3", "not-whole"],
    ["2.5", "not-whole"],
    [String(MAX_SHORTLIST_SIZE + 1), "range"],
  ] as const)("refuses %j, says why and keeps the length it had", async (typed, problem) => {
    const { root, storage } = await shortlistOf(new IDBFactory(), "backend", { messages });
    type(sizeInput(root), "2");
    await vi.waitFor(() => expect(titles(root)).toHaveLength(2));

    type(sizeInput(root), typed);

    await vi.waitFor(() => expect(root.querySelector('[data-part="size-problem"]')).not.toBeNull());
    const expected = problem === "range" ? messages.shortlist.sizeProblems.range(MAX_SHORTLIST_SIZE) : messages.shortlist.sizeProblems[problem];
    expect(root.querySelector('[data-part="size-problem"]')?.textContent).toBe(expected);
    expect(titles(root)).toHaveLength(2);
    expect(storage.values.get(SHORTLIST_SIZE_STORAGE_KEY)).toBe("2");
    expect(sizeInput(root).getAttribute("aria-invalid")).toBe("true");

    // A valid length clears the problem.
    type(sizeInput(root), "3");
    await vi.waitFor(() => expect(root.querySelector('[data-part="size-problem"]')).toBeNull());
    expect(titles(root)).toHaveLength(3);
  });
});

describe("the saved shortlist length", () => {
  it("accepts whole numbers from 1 to the most a run keeps and says why it refuses anything else", () => {
    expect([" 50 ", "1", String(MAX_SHORTLIST_SIZE)].map(parseShortlistSize)).toEqual([{ size: 50 }, { size: 1 }, { size: MAX_SHORTLIST_SIZE }]);
    expect(["", "  ", "1.5", "abc", "-1", "1e2", "+5"].map(parseShortlistSize)).toEqual([{ problem: "empty" }, { problem: "empty" }, ...Array(5).fill({ problem: "not-whole" })]);
    expect(["0", "00", String(MAX_SHORTLIST_SIZE + 1)].map(parseShortlistSize)).toEqual(Array(3).fill({ problem: "range" }));
  });

  it("falls back to 50 for anything missing or invalid", () => {
    expect([undefined, "", "0", "-1", "1.5", "x", "201", "[]"].map((saved) => loadShortlistSize(saved === undefined ? undefined : memoryStorage({ [SHORTLIST_SIZE_STORAGE_KEY]: saved })))).toEqual(Array(8).fill(50));
    expect(loadShortlistSize(memoryStorage({ [SHORTLIST_SIZE_STORAGE_KEY]: "200" }))).toBe(200);
    expect(loadShortlistSize(memoryStorage({ [SHORTLIST_SIZE_STORAGE_KEY]: "1" }))).toBe(1);
  });
});

describe("rating from the shortlist", () => {
  it("saves a label for the shortlist's variant from a row and shows it again, with the posting frozen", async () => {
    const { root, labelStore } = await shortlistOf(new IDBFactory(), "cook");
    expect(titles(root)[0]).toBe("Line Cook");

    click(rowOf(root, "Line Cook").querySelector<HTMLButtonElement>('.rating[data-variant="cook"] button[data-rating="3"]')!);

    await vi.waitFor(async () => expect(await labelStore.list()).toHaveLength(1));
    const [label] = await labelStore.list();
    expect(label).toMatchObject({ variantId: "cook", rating: 3, ratedOn: "2026-12-13", snapshot: { id: "fakeboard:b1", title: "Line Cook", text: "Full text of fakeboard:b1" } });
    await vi.waitFor(() => expect(rowOf(root, "Line Cook").querySelector('.rating button[data-rating="3"]')?.getAttribute("aria-pressed")).toBe("true"));
    expect(rowOf(root, "Backend Engineer").querySelector('.rating button[aria-pressed="true"]')).toBeNull();

    // Changing and removing work as in the list.
    click(rowOf(root, "Line Cook").querySelector<HTMLButtonElement>('.rating button[data-rating="1"]')!);
    await vi.waitFor(async () => expect((await labelStore.list())[0]?.rating).toBe(1));
    click(rowOf(root, "Line Cook").querySelector<HTMLButtonElement>(".rating .rate-remove")!);
    await vi.waitFor(async () => expect(await labelStore.list()).toHaveLength(0));
  });

  it("rates from the detail view opened from the shortlist, for the shortlist's variant too", async () => {
    const { root, labelStore } = await shortlistOf(new IDBFactory(), "cook");
    click(rowOf(root, "Line Cook").querySelector<HTMLButtonElement>('[data-action="open-posting"]')!);
    await vi.waitFor(() => expect(root.querySelector(".detail")).not.toBeNull());

    click(root.querySelector<HTMLButtonElement>('.detail .rating[data-variant="cook"] button[data-rating="2"]')!);

    await vi.waitFor(async () => expect(await labelStore.list()).toHaveLength(1));
    expect(await labelStore.list()).toEqual([expect.objectContaining({ variantId: "cook", rating: 2, snapshot: expect.objectContaining({ id: "fakeboard:b1" }) })]);
    // The rating is there on the shortlist row after returning.
    click(root.querySelector<HTMLButtonElement>(".detail .back, .detail [data-action='back']") ?? [...root.querySelectorAll<HTMLButtonElement>(".detail button")].find((button) => /back/i.test(button.textContent ?? ""))!);
    await vi.waitFor(() => expect(root.querySelector(".detail")).toBeNull());
    expect(rowOf(root, "Line Cook").querySelector('.rating button[data-rating="2"]')?.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("marks, filters and the detail view on shortlist rows", () => {
  it("marks a row, and the chosen list narrows the shortlist like the job list", async () => {
    const { root } = await shortlistOf(new IDBFactory(), "backend");
    expect(titles(root)).toHaveLength(3);

    click(rowOf(root, "Backend Engineer Rust").querySelector<HTMLButtonElement>('.mark[data-kind="hidden"]')!);
    // The "Open" list leaves out hidden postings, as the job list does; the others keep the place they have in the shortlist.
    await vi.waitFor(() => expect(titles(root)).toHaveLength(2));
    expect([...root.querySelectorAll(".shortlist tbody tr .rank")].map((cell) => cell.textContent)).toEqual(["1", "3"]);
    expect(root.querySelector(".top-bar .summary")?.textContent).toBe(en.shortlist.countOf(2, 3));

    click(rowOf(root, "Backend Engineer").querySelector<HTMLButtonElement>('.mark[data-kind="interesting"]')!);
    await vi.waitFor(() => expect(rowOf(root, "Backend Engineer").getAttribute("data-mark")).toBe("interesting"));

    // The sidebar lists keep the shortlist open and show its rows of that list.
    const listButton = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('.sidebar nav[aria-label] .nav-item')].find((button) => button.querySelector(".label")?.textContent === name)!;
    click(listButton(en.marks.viewNames.hidden));
    await vi.waitFor(() => expect(titles(root)).toEqual(["Backend Engineer Rust"]));
    expect(root.querySelector(".shortlist")).not.toBeNull();
    click(listButton(en.marks.viewNames.interesting));
    await vi.waitFor(() => expect(titles(root)).toEqual(["Backend Engineer"]));
    click(listButton(en.marks.viewNames.all));
    await vi.waitFor(() => expect(titles(root)).toHaveLength(3));
  });

  it("narrows the shortlist by the search and the filter card, and says when nothing matches", async () => {
    const { root } = await shortlistOf(new IDBFactory(), "backend");
    const search = root.querySelector<HTMLInputElement>('.top-bar input[type="search"]')!;

    type(search, "rust");
    await vi.waitFor(() => expect(titles(root)).toEqual(["Backend Engineer Rust"]));
    expect(root.querySelector(".top-bar .summary")?.textContent).toBe(en.shortlist.countOf(1, 3));

    type(search, "no such title");
    await vi.waitFor(() => expect(root.querySelector('[data-part="no-rows-match"]')?.textContent).toBe(en.shortlist.noRowsMatch));
    expect(root.querySelector(".shortlist table")).toBeNull();

    type(search, "");
    await vi.waitFor(() => expect(titles(root)).toHaveLength(3));
  });

  it("steps through the shortlist order, not the order of the job list, and returns to the shortlist", async () => {
    const { root } = await shortlistOf(new IDBFactory(), "cook");
    // The job list sorts by title ascending; the cook's shortlist starts with the line cook.
    expect(titles(root)[0]).toBe("Line Cook");
    const order = titles(root);

    click(rowOf(root, "Line Cook").querySelector<HTMLButtonElement>('[data-action="open-posting"]')!);
    await vi.waitFor(() => expect(root.querySelector(".detail")).not.toBeNull());
    const position = () => root.querySelector(".stepper .position")?.textContent;
    const shown = () => root.querySelector(".detail h2")?.textContent;
    expect(position()).toBe("1 / 3");
    expect(shown()).toBe("Line Cook");

    click(root.querySelector<HTMLButtonElement>('.stepper button[aria-label="Next job"]')!);
    expect(shown()).toBe(order[1]);
    expect(position()).toBe("2 / 3");
    click(root.querySelector<HTMLButtonElement>('.stepper button[aria-label="Next job"]')!);
    expect(shown()).toBe(order[2]);
    expect(root.querySelector<HTMLButtonElement>('.stepper button[aria-label="Next job"]')?.disabled).toBe(true);
    click(root.querySelector<HTMLButtonElement>('.stepper button[aria-label="Previous job"]')!);
    expect(shown()).toBe(order[1]);

    act(() => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => expect(root.querySelector(".detail")).toBeNull());
    expect(titles(root)).toEqual(order);
  });

  it("steps only through the rows the filters leave", async () => {
    const { root } = await shortlistOf(new IDBFactory(), "backend");
    const search = root.querySelector<HTMLInputElement>('.top-bar input[type="search"]')!;
    type(search, "backend");
    await vi.waitFor(() => expect(titles(root)).toHaveLength(2));
    const order = titles(root);

    click(rowOf(root, order[0] ?? "").querySelector<HTMLButtonElement>('[data-action="open-posting"]')!);
    await vi.waitFor(() => expect(root.querySelector(".detail")).not.toBeNull());
    expect(root.querySelector(".stepper .position")?.textContent).toBe("1 / 2");
  });

  it("keeps the job list unchanged when the shortlist is closed", async () => {
    const { root } = await shortlistOf(new IDBFactory(), "cook");
    click(nav(root));
    await vi.waitFor(() => expect(root.querySelector(".shortlist")).toBeNull());
    expect([...root.querySelectorAll("tbody tr .title .name")].map((name) => name.textContent)).toEqual(["Backend Engineer", "Backend Engineer Rust", "Line Cook"]);
  });
});

describe("dataset hints under the shortlist", () => {
  const entryOf = (postingId: string, title: string, company: string, score: number, ranks: { lexicalRank: number; denseRank: number }): Shortlist["entries"][number] => ({
    postingId,
    company,
    title,
    locations: [],
    url: `https://fakeboard.invalid/${postingId.split(":")[1]}`,
    score,
    label: labelOfScore(score),
    source: "fallback-rule",
    ...ranks,
  });
  /** A stored shortlist of the cook variant with ranks that disagree: the cook is first in BM25 but last in the dense ranking. */
  const stored: Shortlist = {
    schemaVersion: SHORTLIST_SCHEMA_VERSION,
    variantId: "cook",
    computedAt: "2026-12-13T09:00:00.000Z",
    profileVersion: 1,
    considered: 3,
    passedFilters: 3,
    reranker: false,
    failedBatches: 0,
    entries: [
      entryOf("fakeboard:b1", "Line Cook", "Marblefield Example AG", 40, { lexicalRank: 1, denseRank: 3 }),
      entryOf("fakeboard:a1", "Backend Engineer", "Quillfeather Example GmbH", 30, { lexicalRank: 2, denseRank: 2 }),
      entryOf("fakeboard:c1", "Backend Engineer Rust", "Quillfeather Example GmbH", 20, { lexicalRank: 3, denseRank: 1 }),
    ],
  };
  const hints = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-part="hints"]')!;
  const suggested = (root: HTMLElement) => [...hints(root).querySelectorAll<HTMLElement>(".hint-list > li")].map((item) => item.getAttribute("data-posting"));

  async function openStored(messages: Messages = en): Promise<Mounted> {
    const factory = new IDBFactory();
    await indexedDbShortlistStore(factory).put(stored);
    return shortlistOf(factory, "cook", { messages });
  }

  it.each([
    ["English", en],
    ["German", de],
  ] as const)("shows the coverage figure and the suggestions with their reasons in %s, and updates them after a rating", async (_language, messages) => {
    const { root, labelStore } = await openStored(messages);
    const t = messages.shortlist.hints;
    expect(hints(root).querySelector('[data-part="coverage"]')?.textContent).toBe(t.coverage(0, 3));
    // Top place for all three; the two with differing ranks also qualify for a disagreement, listed once with both reasons.
    expect(suggested(root)).toEqual(["fakeboard:b1", "fakeboard:a1", "fakeboard:c1"]);
    const cook = hints(root).querySelector('li[data-posting="fakeboard:b1"]')!;
    expect([...cook.querySelectorAll("[data-reason]")].map((item) => item.textContent)).toEqual([t.reasons.top(1), t.reasons.disagreement(1, 3)]);
    expect([...hints(root).querySelectorAll('li[data-posting="fakeboard:a1"] [data-reason]')].map((item) => item.getAttribute("data-reason"))).toEqual(["top"]);

    // Rating a suggested posting in place saves the label and moves the figure and the list.
    click(cook.querySelector<HTMLButtonElement>('.rating[data-variant="cook"] button[data-rating="3"]')!);
    await vi.waitFor(async () => expect(await labelStore.list()).toEqual([expect.objectContaining({ variantId: "cook", rating: 3, snapshot: expect.objectContaining({ id: "fakeboard:b1" }) })]));
    await vi.waitFor(() => expect(hints(root).querySelector('[data-part="coverage"]')?.textContent).toBe(t.coverage(1, 3)));
    expect(suggested(root)).toEqual(["fakeboard:a1", "fakeboard:c1"]);
    expect([...hints(root).querySelectorAll('li[data-posting="fakeboard:c1"] [data-reason]')].map((item) => item.getAttribute("data-reason"))).toEqual(["top", "disagreement"]);

    click(hints(root).querySelector<HTMLButtonElement>('li[data-posting="fakeboard:a1"] button[data-rating="1"]')!);
    click(hints(root).querySelector<HTMLButtonElement>('li[data-posting="fakeboard:c1"] button[data-rating="0"]')!);
    await vi.waitFor(() => expect(hints(root).querySelector('[data-part="hints-none"]')?.textContent).toBe(t.none));
    expect(hints(root).querySelector('[data-part="coverage"]')?.textContent).toBe(t.coverage(3, 3));
    expect(hints(root).querySelector(".hint-list")).toBeNull();
  });

  it("suggests a marked posting that is not rated, with the mark as its reason, and not after it is rated", async () => {
    const { root } = await openStored();
    click(rowOf(root, "Line Cook").querySelector<HTMLButtonElement>('.mark[data-kind="interesting"]')!);
    await vi.waitFor(() => expect(hints(root).querySelector('li[data-posting="fakeboard:b1"] [data-reason="marked"]')?.textContent).toBe(en.shortlist.hints.reasons.marked.interesting));
    // One entry for the posting, with the mark first.
    expect(suggested(root).filter((id) => id === "fakeboard:b1")).toHaveLength(1);
    expect([...hints(root).querySelectorAll('li[data-posting="fakeboard:b1"] [data-reason]')].map((item) => item.getAttribute("data-reason"))).toEqual(["marked", "top", "disagreement"]);

    click(rowOf(root, "Line Cook").querySelector<HTMLButtonElement>('.rating button[data-rating="2"]')!);
    await vi.waitFor(() => expect(hints(root).querySelector('li[data-posting="fakeboard:b1"]')).toBeNull());
  });
});

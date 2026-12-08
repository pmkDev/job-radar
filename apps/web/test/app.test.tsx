// @vitest-environment happy-dom
import { jobSummary, type RegionDefinition, type RunResult, type SourceStatus } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { localStorageMarkStore, type MarkStore } from "../src/marks-store.js";
import { markOf, markPosting, NO_MARKS } from "../src/marks.js";
import { en } from "../src/i18n/en.js";
import { radarView, type RadarView } from "../src/radar.js";
import { VIEW_STORAGE_KEY, type KeyValueStore } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const plugins = [
  fakeBoard("fakeboard", "Fake Board"),
  fakeBoard("brokenboard", "Broken Board"),
  fakeBoard("emptyboard", "Empty Board"),
  fakeBoard("closedboard", "Closed Board", { cors: false }),
];

function status(fields: Partial<SourceStatus> & Pick<SourceStatus, "source" | "label" | "state">): SourceStatus {
  return { kind: "board", jobs: 0, requests: 0, pages: { cache: 0, unchanged: 0, loaded: 0, old: 0 }, bytes: 0, dropped: 0, errors: [], ...fields };
}

/** What a runner could return for the first three plugins; the fourth has no CORS and did not run. */
const runnerResult: RunResult = {
  jobs: [
    jobSummary({
      source: "fakeboard",
      nativeId: "a1",
      company: "Acme Widgets",
      title: "Backend Engineer",
      url: "https://fakeboard.invalid/acme/a1?ref=radar",
      locations: ["Berlin", "Remote"],
      workModel: "Hybrid",
      postedAt: "2026-11-30",
      compensation: "EUR 70,000 - 90,000",
    }),
    jobSummary({ source: "fakeboard", nativeId: "g1", company: "Globex", title: "Data Analyst", url: "https://fakeboard.invalid/globex/g1" }),
  ],
  sources: [
    status({ source: "fakeboard", label: "Fake Board", state: "ok", jobs: 2, pages: { cache: 1, unchanged: 1, loaded: 1, old: 0 }, cacheAgeMs: 2 * 3_600_000 }),
    status({
      source: "brokenboard",
      label: "Broken Board",
      state: "error",
      errors: [{ target: "initech", code: "NETWORK", message: "Broken Board answered with HTTP 500" }],
    }),
    status({ source: "emptyboard", label: "Empty Board", state: "skipped", note: "No companies or search terms configured" }),
  ],
};

/** Four invented jobs for the filter and sort examples; the American one lies outside the default region. */
const filterResult: RunResult = {
  jobs: [
    jobSummary({
      source: "fakeboard",
      nativeId: "a1",
      company: "Acme Widgets",
      title: "Backend Engineer",
      url: "https://fakeboard.invalid/acme/a1",
      locations: ["Berlin"],
      workModel: "Hybrid",
      postedAt: "2026-11-30",
    }),
    jobSummary({
      source: "fakeboard",
      nativeId: "b1",
      company: "Globex",
      title: "Data Analyst",
      url: "https://fakeboard.invalid/globex/b1",
      locations: ["Vienna"],
      workModel: "OnSite",
      postedAt: "2026-12-03",
    }),
    jobSummary({
      source: "fakeboard",
      nativeId: "c1",
      company: "Initech",
      title: "Product Designer",
      url: "https://fakeboard.invalid/initech/c1",
      locations: ["Austin, TX"],
      workModel: "Remote",
      postedAt: "2026-11-25",
    }),
    jobSummary({
      source: "fakeboard",
      nativeId: "d1",
      company: "Hooli",
      title: "Frontend Developer",
      url: "https://fakeboard.invalid/hooli/d1",
      workModel: "Remote",
      postedAt: "2026-10-01",
    }),
  ],
  sources: [status({ source: "fakeboard", label: "Fake Board", state: "ok", jobs: 4 })],
};

/** A storage whose saved view shows jobs anywhere, so that no job is hidden by the default region. */
function anywhere(): KeyValueStore {
  return memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }) });
}

const NOW = Date.UTC(2026, 11, 6, 12);

let container: HTMLElement | undefined;

function mount(
  load: (region: RegionDefinition | undefined) => Promise<RadarView>,
  storage: KeyValueStore = anywhere(),
  markStore: MarkStore = memoryMarkStore(),
): HTMLElement {
  container = document.createElement("div");
  document.body.append(container);
  render(<App load={load} messages={en} storage={storage} markStore={markStore} now={() => NOW} />, container);
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
});

function titles(root: HTMLElement): string[] {
  return [...root.querySelectorAll("tbody tr")].map((row) => row.querySelector(".title .name")?.textContent ?? "");
}

/** Opens or closes the filter card with the filter icon in the top bar. */
function filterCard(root: HTMLElement, open: boolean): void {
  const toggle = root.querySelector<HTMLButtonElement>("button.filter-toggle");
  if (!toggle) throw new Error("No filter icon");
  if ((toggle.getAttribute("aria-expanded") === "true") !== open) act(() => toggle.click());
}

function control<T extends Element>(root: HTMLElement, label: string, selector: string): T {
  filterCard(root, true);
  const found = [...root.querySelectorAll("label")].find((item) => item.textContent?.startsWith(label))?.querySelector<T>(selector);
  if (!found) throw new Error(`No control labelled ${label}`);
  return found;
}

function searchField(root: HTMLElement): HTMLInputElement {
  const found = root.querySelector<HTMLInputElement>('input[type="search"]');
  if (!found) throw new Error("No search field");
  return found;
}

function choose(root: HTMLElement, label: string, value: string): void {
  const select = control<HTMLSelectElement>(root, label, "select");
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

/** The first button whose text, or else accessible label, starts with `text`. */
function button(root: HTMLElement, text: string): HTMLButtonElement {
  const found = [...root.querySelectorAll("button")].find((item) => (item.textContent?.trim() || item.getAttribute("aria-label") || "").startsWith(text));
  if (!found) throw new Error(`No button ${text}`);
  return found;
}

function cellTexts(row: Element): string[] {
  return [...row.querySelectorAll("td")].map((cell) => cell.textContent?.trim() ?? "");
}

/** The id of the posting with `title` in `filterResult`. */
function jobIdOf(title: string): string {
  const row = radarView(plugins, filterResult).rows.find((candidate) => candidate.title === title);
  if (!row) throw new Error(`No job ${title}`);
  return row.id;
}

/** A source's state in words: the tooltip of its line in the sidebar. */
function sourceLine(root: HTMLElement, label: string): string {
  const line = [...root.querySelectorAll(".sidebar [data-source]")].find((item) => item.querySelector(".source-name")?.textContent === label);
  return line?.getAttribute("title") ?? "";
}

describe("App", () => {
  it("shows a row per job and a status per source for a runner result", async () => {
    const root = mount(async () => radarView(plugins, runnerResult));

    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(2));
    const [first, second] = root.querySelectorAll("tbody tr");
    expect(cellTexts(first!).slice(0, 8)).toEqual(["Acme Widgets", "Backend Engineer", "Berlin, Remote", "Hybrid", "EUR 70,000 - 90,000", "Nov 30, 2026", "Fake Board", "Open posting"]);
    expect(cellTexts(second!).slice(0, 8)).toEqual(["Globex", "Data Analyst", "", "Not stated", "", "no date", "Fake Board", "Open posting"]);
    expect(first!.querySelector("a")?.getAttribute("href")).toBe("https://fakeboard.invalid/acme/a1?ref=radar");
    expect(root.textContent).toContain("2 jobs");

    expect(sourceLine(root, "Fake Board")).toBe("Fake Board: ok · 2 jobs · 1 loaded, 1 unchanged, 1 from cache · oldest cached data from 2 hours ago");
    expect(sourceLine(root, "Broken Board")).toBe("Broken Board: failed · initech: Broken Board answered with HTTP 500");
    expect(sourceLine(root, "Empty Board")).toBe("Empty Board: skipped · No companies or search terms configured");
    expect(sourceLine(root, "Closed Board")).toBe("Closed Board: not available in the browser");
  });

  it("puts the table in a labelled region that a keyboard user can focus and scroll sideways", async () => {
    const root = mount(async () => radarView(plugins, runnerResult));

    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(2));
    const region = root.querySelector('[role="region"]');
    expect(region?.getAttribute("aria-label")).toBe(en.tableLabel);
    expect(region?.getAttribute("tabindex")).toBe("0");
    expect(region?.querySelector("table")).not.toBeNull();
  });

  it("loads again when the user refreshes", async () => {
    const load = vi
      .fn<() => Promise<RadarView>>()
      .mockResolvedValueOnce(radarView(plugins, { jobs: [], sources: [] }))
      .mockResolvedValueOnce(radarView(plugins, runnerResult));
    const root = mount(load);
    await vi.waitFor(() => expect(root.textContent).toContain("No jobs yet."));

    button(root, "Refresh").click();

    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(2));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("keeps the last jobs on screen when a refresh fails", async () => {
    const load = vi
      .fn<() => Promise<RadarView>>()
      .mockResolvedValueOnce(radarView(plugins, runnerResult))
      .mockRejectedValueOnce(new Error("storage is gone"));
    const root = mount(load);
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(2));

    button(root, "Refresh").click();

    await vi.waitFor(() => expect(root.textContent).toContain("Could not load jobs: storage is gone"));
    expect(root.querySelectorAll("tbody tr")).toHaveLength(2);
  });

  it("links a job only when it has a link", async () => {
    const view = radarView(plugins, runnerResult);
    const { url: _url, ...withoutLink } = view.rows[1]!;
    const root = mount(async () => ({ ...view, rows: [view.rows[0]!, withoutLink] }));

    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(2));
    expect(root.querySelectorAll("tbody a")).toHaveLength(1);
  });

  it("says why nothing could be loaded", async () => {
    const root = mount(async () => {
      throw new Error("maxPages must be a whole number of at least 1");
    });

    await vi.waitFor(() => expect(root.textContent).toContain("Could not load jobs: maxPages must be a whole number of at least 1"));
  });
});

describe("App filters and sorting", () => {
  async function ready(storage?: KeyValueStore): Promise<HTMLElement> {
    const root = mount(async () => radarView(plugins, filterResult), storage);
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr").length).toBeGreaterThan(0));
    return root;
  }

  it("starts with DACH or remote and the newest jobs first", async () => {
    const root = await ready(memoryStorage());

    expect(titles(root)).toEqual(["Data Analyst", "Backend Engineer", "Frontend Developer"]);
    expect(root.querySelector("[role=status]")?.textContent).toBe("3 of 4 jobs");
    expect(control<HTMLSelectElement>(root, "Region", "select").value).toBe("dach-or-remote");
    expect(root.querySelector("th[aria-sort]")?.textContent).toContain("Posted");
    expect(root.querySelector("th[aria-sort]")?.getAttribute("aria-sort")).toBe("descending");
  });

  it("shows every region's jobs when the region is set to anywhere", async () => {
    const root = await ready(memoryStorage());

    choose(root, "Region", "");

    await vi.waitFor(() => expect(titles(root)).toEqual(["Data Analyst", "Backend Engineer", "Product Designer", "Frontend Developer"]));
    expect(root.querySelector("[role=status]")?.textContent).toBe("4 jobs");
  });

  it("asks for the selected region, and again when it changes", async () => {
    const load = vi.fn<(region: RegionDefinition | undefined) => Promise<RadarView>>(async () => radarView(plugins, filterResult));
    const root = mount(load, memoryStorage());
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(3));
    expect(load.mock.calls.map(([region]) => region?.id)).toEqual(["dach-or-remote"]);

    choose(root, "Region", "us");
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(load.mock.calls[1]?.[0]?.id).toBe("us");

    choose(root, "Region", "");
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(3));
    expect(load.mock.calls[2]?.[0]).toBeUndefined();
  });

  it("narrows the list by a role chip and by text", async () => {
    const root = await ready();
    filterCard(root, true);

    button(root, "Backend").click();
    await vi.waitFor(() => expect(titles(root)).toEqual(["Backend Engineer"]));
    expect(button(root, "Backend").getAttribute("aria-pressed")).toBe("true");

    button(root, "Backend").click();
    await vi.waitFor(() => expect(titles(root)).toHaveLength(4));
    const search = searchField(root);
    search.value = "design";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(titles(root)).toEqual(["Product Designer"]));
  });

  it("sorts by a column and reverses the order on a second click", async () => {
    const root = await ready();

    button(root, "Company").click();
    await vi.waitFor(() => expect(titles(root)).toEqual(["Backend Engineer", "Data Analyst", "Frontend Developer", "Product Designer"]));
    expect(button(root, "Company").closest("th")?.getAttribute("aria-sort")).toBe("ascending");

    button(root, "Company").click();
    await vi.waitFor(() => expect(titles(root)).toEqual(["Product Designer", "Frontend Developer", "Data Analyst", "Backend Engineer"]));
    expect(button(root, "Company").closest("th")?.getAttribute("aria-sort")).toBe("descending");
  });

  it("keeps the filters and the sort order after a reload", async () => {
    const storage = memoryStorage();
    const first = await ready(storage);
    choose(first, "Work model", "remote");
    await vi.waitFor(() => expect(titles(first)).toEqual(["Frontend Developer"]));
    button(first, "Title").click();
    render(null, container as HTMLElement);
    container?.remove();

    const second = await ready(storage);

    expect(titles(second)).toEqual(["Frontend Developer"]);
    expect(control<HTMLSelectElement>(second, "Work model", "select").value).toBe("remote");
    expect(button(second, "Title").closest("th")?.getAttribute("aria-sort")).toBe("ascending");
  });

  it("says when no job matches and offers to reset the filters", async () => {
    const root = await ready();
    const search = searchField(root);
    search.value = "astronaut";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(root.textContent).toContain("No job matches these filters."));
    filterCard(root, true);

    button(root, "Reset filters").click();

    await vi.waitFor(() => expect(titles(root)).toEqual(["Data Analyst", "Backend Engineer", "Frontend Developer"]));
    expect(search.value).toBe("");
  });

  function typeText(root: HTMLElement, value: string): void {
    const search = searchField(root);
    search.value = value;
    search.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function countAtTable(root: HTMLElement): string | undefined {
    return root.querySelector("[role=status]")?.textContent ?? undefined;
  }

  /** The active filters as chips; they show while the filter card is closed. */
  function activeChips(root: HTMLElement): string[] {
    filterCard(root, false);
    return [...root.querySelectorAll(".active-filters button")].map((chip) => chip.getAttribute("aria-label") ?? "");
  }

  it("shows how many jobs the table lists of all, and updates it with every filter", async () => {
    const root = await ready(memoryStorage());
    expect(countAtTable(root)).toBe("3 of 4 jobs");

    choose(root, "Region", "");
    await vi.waitFor(() => expect(countAtTable(root)).toBe("4 jobs"));

    typeText(root, "analyst");
    await vi.waitFor(() => expect(countAtTable(root)).toBe("1 of 4 jobs"));

    typeText(root, "astronaut");
    await vi.waitFor(() => expect(countAtTable(root)).toBe("0 of 4 jobs"));
    expect(root.textContent).toContain("No job matches these filters.");
  });

  it("lists the active filters and offers no chip while none narrows the list", async () => {
    const root = await ready(anywhere());
    expect(root.querySelector(".active-filters")).toBeNull();

    typeText(root, "analyst");
    await vi.waitFor(() => expect(activeChips(root)).toHaveLength(1));
    choose(root, "Work model", "hybrid");

    await vi.waitFor(() =>
      expect(activeChips(root)).toEqual(["Remove filter: Title or team contains: analyst", "Remove filter: Work model: Hybrid"]),
    );
  });

  it("removes one filter with its chip and keeps the others", async () => {
    const root = await ready(memoryStorage());
    typeText(root, "engineer");
    await vi.waitFor(() => expect(activeChips(root)).toHaveLength(2));
    choose(root, "Work model", "hybrid");
    await vi.waitFor(() => expect(titles(root)).toEqual(["Backend Engineer"]));
    filterCard(root, false);

    button(root, "Title or team contains: engineer").click();

    await vi.waitFor(() => expect(searchField(root).value).toBe(""));
    expect(control<HTMLSelectElement>(root, "Work model", "select").value).toBe("hybrid");
    expect(control<HTMLSelectElement>(root, "Region", "select").value).toBe("dach-or-remote");
    expect(titles(root)).toEqual(["Backend Engineer"]);
    expect(activeChips(root).map((label) => label.replace(/^Remove filter: /, "").split(":")[0])).toEqual(["Region", "Work model"]);
    expect(countAtTable(root)).toBe("1 of 4 jobs");
  });

  it("removes the region with its chip to show jobs from anywhere, and still resets everything at once", async () => {
    const root = await ready(memoryStorage());
    typeText(root, "analyst");
    await vi.waitFor(() => expect(titles(root)).toEqual(["Data Analyst"]));

    filterCard(root, false);
    button(root, "Region:").click();
    await vi.waitFor(() => expect(control<HTMLSelectElement>(root, "Region", "select").value).toBe(""));
    expect(titles(root)).toEqual(["Data Analyst"]);

    choose(root, "Work model", "hybrid");
    await vi.waitFor(() => expect(root.textContent).toContain("No job matches these filters."));
    filterCard(root, true);
    button(root, "Reset filters").click();

    await vi.waitFor(() => expect(titles(root)).toEqual(["Data Analyst", "Backend Engineer", "Frontend Developer"]));
    expect(searchField(root).value).toBe("");
    expect(control<HTMLSelectElement>(root, "Work model", "select").value).toBe("");
  });
});

describe("App marks and views", () => {
  /** `filterResult` holds Backend Engineer, Data Analyst, Product Designer and Frontend Developer. */
  async function ready(markStore: MarkStore = memoryMarkStore(), storage?: KeyValueStore): Promise<HTMLElement> {
    const root = mount(async () => radarView(plugins, filterResult), storage, markStore);
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr").length).toBeGreaterThan(0));
    return root;
  }

  function rowOf(root: HTMLElement, title: string): HTMLElement {
    const found = [...root.querySelectorAll<HTMLElement>("tbody tr")].find((row) => row.querySelector(".title .name")?.textContent === title);
    if (!found) throw new Error(`No row ${title}`);
    return found;
  }

  function mark(root: HTMLElement, title: string, action: "interesting" | "applied" | "hidden"): void {
    button(rowOf(root, title), `Mark ${action}`).click();
  }

  async function inView(root: HTMLElement, name: string, expected: string[]): Promise<void> {
    button(root, name).click();
    await vi.waitFor(() => expect(titles(root)).toEqual(expected));
  }

  it("shows the open postings first, and a mark button state per row", async () => {
    const root = await ready();

    expect(button(root, "Open").getAttribute("aria-pressed")).toBe("true");
    expect(titles(root)).toHaveLength(4);
    expect(button(rowOf(root, "Data Analyst"), "Mark interesting").getAttribute("aria-pressed")).toBe("false");
  });

  it("marks a posting as interesting, lists it under interesting, and unmarks it with a second click", async () => {
    const root = await ready();

    mark(root, "Data Analyst", "interesting");
    await vi.waitFor(() => expect(button(rowOf(root, "Data Analyst"), "Mark interesting").getAttribute("aria-pressed")).toBe("true"));
    await inView(root, "Interesting", ["Data Analyst"]);

    mark(root, "Data Analyst", "interesting");
    await vi.waitFor(() => expect(root.textContent).toContain("Nothing in this list yet."));
    expect(titles(root)).toEqual([]);
  });

  it("moves an applied posting out of open, dates it with today and lets the user change the date", async () => {
    const markStore = memoryMarkStore();
    const root = await ready(markStore);

    mark(root, "Backend Engineer", "applied");
    await vi.waitFor(() => expect(titles(root)).not.toContain("Backend Engineer"));
    await inView(root, "Applied", ["Backend Engineer"]);
    const date = control<HTMLInputElement>(root, "Applied on", "input");
    expect(date.value).toBe("2026-12-06");

    date.value = "2026-11-28";
    date.dispatchEvent(new Event("change", { bubbles: true }));

    await vi.waitFor(() => expect(markOf(markStore.saved, jobIdOf("Backend Engineer"))?.appliedOn).toBe("2026-11-28"));
  });

  it("restores the stored date when the date field is cleared or holds no day", async () => {
    const root = await ready();
    mark(root, "Backend Engineer", "applied");
    await inView(root, "Applied", ["Backend Engineer"]);
    const date = control<HTMLInputElement>(root, "Applied on", "input");

    for (const typed of ["", "20266-11-28"]) {
      date.value = typed;
      date.dispatchEvent(new Event("change", { bubbles: true }));
      expect(date.value).toBe("2026-12-06");
    }
  });

  it("names the posting on each mark button", async () => {
    const root = await ready();

    expect([...rowOf(root, "Data Analyst").querySelectorAll("button.mark")].map((item) => item.getAttribute("aria-label"))).toEqual([
      "Mark interesting: Data Analyst at Globex",
      "Mark applied: Data Analyst at Globex",
      "Mark hidden: Data Analyst at Globex",
    ]);
  });

  it("keeps marks that another tab saved in the meantime", async () => {
    const markStore = memoryMarkStore();
    const root = await ready(markStore);
    const other = radarView(plugins, filterResult).rows.find(({ title }) => title === "Product Designer");
    if (!other) throw new Error("No Product Designer");
    markStore.saved = markPosting(markStore.saved, other, "hidden", "2026-12-05");

    mark(root, "Data Analyst", "interesting");

    await vi.waitFor(() => expect(markStore.saved.marks.map(({ kind }) => kind).sort()).toEqual(["hidden", "interesting"]));
  });

  it("hides a posting from open and shows it under hidden and all", async () => {
    const root = await ready();

    mark(root, "Product Designer", "hidden");
    await vi.waitFor(() => expect(titles(root)).toHaveLength(3));
    await inView(root, "Hidden", ["Product Designer"]);
    await vi.waitFor(() => expect(button(rowOf(root, "Product Designer"), "Mark hidden").getAttribute("aria-pressed")).toBe("true"));

    button(root, "All").click();
    await vi.waitFor(() => expect(titles(root)).toHaveLength(4));
  });

  it("replaces a mark with another one", async () => {
    const root = await ready();
    mark(root, "Data Analyst", "interesting");
    await inView(root, "Interesting", ["Data Analyst"]);

    mark(root, "Data Analyst", "hidden");

    await vi.waitFor(() => expect(root.textContent).toContain("Nothing in this list yet."));
    await inView(root, "Hidden", ["Data Analyst"]);
  });

  it("keeps a marked posting that is no longer advertised in its view and says so", async () => {
    const closed = radarView(plugins, filterResult).rows[0]!;
    const gone = { ...closed, id: "fakeboard:closed", title: "Support Engineer" };
    const root = await ready(memoryMarkStore(markPosting(NO_MARKS, gone, "applied", "2026-11-20")));

    expect(titles(root)).not.toContain("Support Engineer");
    await inView(root, "Applied", ["Support Engineer"]);
    expect(rowOf(root, "Support Engineer").textContent).toContain("No longer advertised");
    expect(control<HTMLInputElement>(root, "Applied on", "input").value).toBe("2026-11-20");
  });

  it("combines a view with the filters", async () => {
    const root = await ready();
    mark(root, "Data Analyst", "interesting");
    mark(root, "Frontend Developer", "interesting");
    await inView(root, "Interesting", ["Data Analyst", "Frontend Developer"]);

    choose(root, "Work model", "remote");

    await vi.waitFor(() => expect(titles(root)).toEqual(["Frontend Developer"]));
    expect(root.querySelector("[role=status]")?.textContent).toBe("1 of 2 jobs");
  });

  it("keeps marks and the chosen view across reloads", async () => {
    const browser = memoryStorage();
    const view = anywhere();
    const first = await ready(localStorageMarkStore(browser), view);
    mark(first, "Data Analyst", "interesting");
    await inView(first, "Interesting", ["Data Analyst"]);
    render(null, container as HTMLElement);
    container?.remove();

    const second = await ready(localStorageMarkStore(browser), view);

    expect(titles(second)).toEqual(["Data Analyst"]);
    expect(button(second, "Interesting").getAttribute("aria-pressed")).toBe("true");
    expect(button(rowOf(second, "Data Analyst"), "Mark interesting").getAttribute("aria-pressed")).toBe("true");
  });

  it("does not touch marks it cannot read and offers no mark buttons", async () => {
    const unreadable: MarkStore = {
      load: async () => {
        throw new Error("marks are from a newer version");
      },
      save: vi.fn(async () => {}),
    };
    const root = await ready(unreadable);

    expect(root.textContent).toContain("Your marks could not be read and stay untouched: marks are from a newer version");
    expect(root.querySelectorAll("tbody button")).toHaveLength(0);
    expect(unreadable.save).not.toHaveBeenCalled();
  });

  it("says when marks cannot be saved and keeps working", async () => {
    const markStore: MarkStore = { load: async () => NO_MARKS, save: async () => Promise.reject(new Error("storage is full")) };
    const root = await ready(markStore);

    mark(root, "Data Analyst", "interesting");

    await vi.waitFor(() => expect(root.textContent).toContain("Your marks could not be saved: storage is full"));
    expect(button(rowOf(root, "Data Analyst"), "Mark interesting").getAttribute("aria-pressed")).toBe("true");
  });
});

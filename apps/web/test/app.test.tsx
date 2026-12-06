// @vitest-environment happy-dom
import { jobSummary, type RegionDefinition, type RunResult, type SourceStatus } from "@job-radar/core";
import { render } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { en } from "../src/i18n/en.js";
import { radarView, type RadarView } from "../src/radar.js";
import { VIEW_STORAGE_KEY, type KeyValueStore } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";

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

/** A storage that keeps its values in a map, like the browser's. */
function memoryStorage(initial: Record<string, string> = {}): KeyValueStore {
  const values = new Map(Object.entries(initial));
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value) };
}

/** A storage whose saved view shows jobs anywhere, so that no job is hidden by the default region. */
function anywhere(): KeyValueStore {
  return memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }) });
}

const NOW = Date.UTC(2026, 11, 6, 12);

let container: HTMLElement | undefined;

function mount(load: (region: RegionDefinition | undefined) => Promise<RadarView>, storage: KeyValueStore = anywhere()): HTMLElement {
  container = document.createElement("div");
  document.body.append(container);
  render(<App load={load} messages={en} storage={storage} now={() => NOW} />, container);
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
});

function titles(root: HTMLElement): string[] {
  return [...root.querySelectorAll("tbody tr")].map((row) => row.querySelector(".title")?.textContent ?? "");
}

function control<T extends Element>(root: HTMLElement, label: string, selector: string): T {
  const found = [...root.querySelectorAll("label")].find((item) => item.textContent?.startsWith(label))?.querySelector<T>(selector);
  if (!found) throw new Error(`No control labelled ${label}`);
  return found;
}

function choose(root: HTMLElement, label: string, value: string): void {
  const select = control<HTMLSelectElement>(root, label, "select");
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

function button(root: HTMLElement, text: string): HTMLButtonElement {
  const found = [...root.querySelectorAll("button")].find((item) => item.textContent?.trim().startsWith(text));
  if (!found) throw new Error(`No button ${text}`);
  return found;
}

function cellTexts(row: Element): string[] {
  return [...row.querySelectorAll("td")].map((cell) => cell.textContent?.trim() ?? "");
}

function sourceLine(root: HTMLElement, label: string): string {
  const line = [...root.querySelectorAll("[data-source]")].find((item) => item.textContent?.includes(label));
  return line?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

describe("App", () => {
  it("shows a row per job and a status per source for a runner result", async () => {
    const root = mount(async () => radarView(plugins, runnerResult));

    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(2));
    const [first, second] = root.querySelectorAll("tbody tr");
    expect(cellTexts(first!)).toEqual(["Acme Widgets", "Backend Engineer", "Berlin, Remote", "Hybrid", "EUR 70,000 - 90,000", "2026-11-30", "Fake Board", "Open posting"]);
    expect(cellTexts(second!)).toEqual(["Globex", "Data Analyst", "", "Not stated", "", "no date", "Fake Board", "Open posting"]);
    expect(first!.querySelector("a")?.getAttribute("href")).toBe("https://fakeboard.invalid/acme/a1?ref=radar");
    expect(root.textContent).toContain("2 jobs");

    expect(sourceLine(root, "Fake Board")).toBe("Fake Board: ok · 2 jobs · 1 loaded, 1 unchanged, 1 from cache · oldest cached data from 2 hours ago");
    expect(sourceLine(root, "Broken Board")).toBe("Broken Board: failed · initech: Broken Board answered with HTTP 500");
    expect(sourceLine(root, "Empty Board")).toBe("Empty Board: skipped · No companies or search terms configured");
    expect(sourceLine(root, "Closed Board")).toBe("Closed Board: not available in the browser");
  });

  it("loads again when the user refreshes", async () => {
    const load = vi
      .fn<() => Promise<RadarView>>()
      .mockResolvedValueOnce(radarView(plugins, { jobs: [], sources: [] }))
      .mockResolvedValueOnce(radarView(plugins, runnerResult));
    const root = mount(load);
    await vi.waitFor(() => expect(root.textContent).toContain("No jobs yet."));

    root.querySelector<HTMLButtonElement>("button")?.click();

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

    root.querySelector<HTMLButtonElement>("button")?.click();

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

    button(root, "Backend").click();
    await vi.waitFor(() => expect(titles(root)).toEqual(["Backend Engineer"]));
    expect(button(root, "Backend").getAttribute("aria-pressed")).toBe("true");

    button(root, "Backend").click();
    await vi.waitFor(() => expect(titles(root)).toHaveLength(4));
    const search = control<HTMLInputElement>(root, "Title or team contains", "input");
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
    const search = control<HTMLInputElement>(root, "Title or team contains", "input");
    search.value = "astronaut";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(root.textContent).toContain("No job matches these filters."));

    button(root, "Reset filters").click();

    await vi.waitFor(() => expect(titles(root)).toEqual(["Data Analyst", "Backend Engineer", "Frontend Developer"]));
    expect(search.value).toBe("");
  });
});

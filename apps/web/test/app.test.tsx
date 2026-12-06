// @vitest-environment happy-dom
import { jobSummary, type RunResult, type SourceStatus } from "@job-radar/core";
import { render } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { en } from "../src/i18n/en.js";
import { radarView, type RadarView } from "../src/radar.js";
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

let container: HTMLElement | undefined;

function mount(load: () => Promise<RadarView>): HTMLElement {
  container = document.createElement("div");
  document.body.append(container);
  render(<App load={load} messages={en} />, container);
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
});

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
    expect(cellTexts(first!)).toEqual(["Acme Widgets", "Backend Engineer", "Berlin, Remote", "Hybrid", "2026-11-30", "Fake Board", "Open posting"]);
    expect(cellTexts(second!)).toEqual(["Globex", "Data Analyst", "", "Not stated", "", "Fake Board", "Open posting"]);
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

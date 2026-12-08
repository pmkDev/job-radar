// @vitest-environment happy-dom
import { jobSummary, type RunResult, type SourceStatus } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en } from "../src/i18n/en.js";
import { radarView } from "../src/radar.js";
import { VIEW_STORAGE_KEY, type KeyValueStore } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const plugins = [
  fakeBoard("fakeboard", "Fake Board"),
  fakeBoard("otherboard", "Other Board"),
  fakeBoard("thirdboard", "Third Board"),
  fakeBoard("emptyboard", "Empty Board"),
  fakeBoard("closedboard", "Closed Board", { cors: false }),
];

function status(fields: Partial<SourceStatus> & Pick<SourceStatus, "source" | "label" | "state">): SourceStatus {
  return { kind: "board", jobs: 0, requests: 0, pages: { cache: 0, unchanged: 0, loaded: 0, old: 0 }, bytes: 0, dropped: 0, errors: [], ...fields };
}

/** Invented jobs from three sources that worked; two more sources did not run and have none. */
const result: RunResult = {
  jobs: [
    jobSummary({ source: "fakeboard", nativeId: "a1", company: "Acme Widgets", title: "Backend Engineer", url: "https://fakeboard.invalid/a1", locations: ["Berlin"], workModel: "Hybrid", postedAt: "2026-11-30" }),
    jobSummary({ source: "otherboard", nativeId: "b1", company: "Globex", title: "Data Analyst", url: "https://otherboard.invalid/b1", locations: ["Vienna"], workModel: "OnSite", postedAt: "2026-12-03" }),
    jobSummary({ source: "thirdboard", nativeId: "c1", company: "Initech", title: "Product Designer", url: "https://thirdboard.invalid/c1", locations: ["Zurich"], workModel: "Remote", postedAt: "2026-11-25" }),
  ],
  sources: [
    status({ source: "fakeboard", label: "Fake Board", state: "ok", jobs: 1 }),
    status({ source: "otherboard", label: "Other Board", state: "ok", jobs: 1 }),
    status({ source: "thirdboard", label: "Third Board", state: "ok", jobs: 1 }),
    status({ source: "emptyboard", label: "Empty Board", state: "skipped", note: "No companies or search terms configured" }),
  ],
};

let container: HTMLElement | undefined;

async function mount(storage: KeyValueStore = memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }) }), messages: typeof en = en): Promise<HTMLElement> {
  container = document.createElement("div");
  document.body.append(container);
  render(<App load={async () => radarView(plugins, result)} messages={messages} storage={storage} markStore={memoryMarkStore()} now={() => Date.UTC(2026, 11, 6, 12)} />, container);
  await vi.waitFor(() => expect(container?.querySelectorAll("tbody tr").length).toBeGreaterThan(0));
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

function titles(root: HTMLElement): string[] {
  return [...root.querySelectorAll("tbody tr")].map((row) => row.querySelector(".title .name")?.textContent ?? "");
}

function source(root: HTMLElement, id: string): HTMLButtonElement {
  const found = root.querySelector<HTMLButtonElement>(`.sidebar [data-source="${id}"] button`);
  if (!found) throw new Error(`No source ${id}`);
  return found;
}

function click(button: HTMLElement): void {
  act(() => button.click());
}

function chips(root: HTMLElement): string[] {
  return [...root.querySelectorAll(".active-filters button")].map((chip) => chip.getAttribute("aria-label") ?? "");
}

function dropdown(root: HTMLElement): HTMLSelectElement {
  const found = [...root.querySelectorAll<HTMLLabelElement>(".filter-card label")].find((label) => label.textContent?.trim().startsWith("Source"))?.querySelector("select");
  if (!found) throw new Error("No source dropdown");
  return found;
}

function openFilterCard(root: HTMLElement): void {
  click(root.querySelector<HTMLButtonElement>("button.filter-toggle") as HTMLButtonElement);
}

describe("filtering by several sources from the sidebar", () => {
  it("shows every job while no source is selected", async () => {
    const root = await mount();

    expect(titles(root)).toHaveLength(3);
    expect(source(root, "fakeboard").getAttribute("aria-pressed")).toBe("false");
    expect(root.querySelector(".active-filters")).toBeNull();
  });

  it("adds each clicked source to the selection and shows the jobs of all of them", async () => {
    const root = await mount();

    click(source(root, "fakeboard"));
    await vi.waitFor(() => expect(titles(root)).toEqual(["Backend Engineer"]));

    click(source(root, "otherboard"));
    await vi.waitFor(() => expect(titles(root).sort()).toEqual(["Backend Engineer", "Data Analyst"]));

    click(source(root, "thirdboard"));
    await vi.waitFor(() => expect(titles(root)).toHaveLength(3));
  });

  it("removes only the source that is clicked a second time", async () => {
    const root = await mount();
    click(source(root, "fakeboard"));
    click(source(root, "otherboard"));
    await vi.waitFor(() => expect(titles(root)).toHaveLength(2));

    click(source(root, "fakeboard"));

    await vi.waitFor(() => expect(titles(root)).toEqual(["Data Analyst"]));
    expect(source(root, "fakeboard").getAttribute("aria-pressed")).toBe("false");
    expect(source(root, "otherboard").getAttribute("aria-pressed")).toBe("true");
  });

  it("highlights the selected sources in the sidebar and lists them as chips", async () => {
    const root = await mount();

    click(source(root, "fakeboard"));
    click(source(root, "thirdboard"));

    await vi.waitFor(() => expect(chips(root)).toEqual(["Remove filter: Source: Fake Board", "Remove filter: Source: Third Board"]));
    expect(source(root, "fakeboard").getAttribute("aria-pressed")).toBe("true");
    expect(source(root, "otherboard").getAttribute("aria-pressed")).toBe("false");
    expect(source(root, "thirdboard").getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector("button.filter-toggle")?.getAttribute("aria-label")).toBe("Filters, 2 active");
  });

  it("removes only that source with the × of its chip", async () => {
    const root = await mount();
    click(source(root, "fakeboard"));
    click(source(root, "otherboard"));
    await vi.waitFor(() => expect(chips(root)).toHaveLength(2));

    click(root.querySelector<HTMLButtonElement>('.active-filters button[aria-label="Remove filter: Source: Fake Board"]') as HTMLButtonElement);

    await vi.waitFor(() => expect(chips(root)).toEqual(["Remove filter: Source: Other Board"]));
    expect(titles(root)).toEqual(["Data Analyst"]);
    expect(source(root, "fakeboard").getAttribute("aria-pressed")).toBe("false");
  });

  it("greys out the sources without jobs and does not select them", async () => {
    const root = await mount();

    for (const id of ["emptyboard", "closedboard"]) {
      const button = source(root, id);
      expect(button.getAttribute("aria-disabled")).toBe("true");
      expect(button.hasAttribute("aria-pressed")).toBe(false);
      click(button);
    }

    expect(titles(root)).toHaveLength(3);
    expect(root.querySelector(".active-filters")).toBeNull();
    // Their state is still told in words, so that one learns why there are no jobs.
    expect(root.querySelector('.sidebar [data-source="closedboard"]')?.getAttribute("title")).toBe("Closed Board: not available in the browser");
  });

  it("lets a source from the dropdown replace a multiple selection", async () => {
    const root = await mount();
    click(source(root, "fakeboard"));
    click(source(root, "otherboard"));
    openFilterCard(root);
    // The dropdown says that several sources are selected and offers no way to choose that.
    await vi.waitFor(() => expect(dropdown(root).selectedOptions[0]?.textContent).toBe("2 sources selected"));
    expect(dropdown(root).selectedOptions[0]?.disabled).toBe(true);

    dropdown(root).value = "thirdboard";
    act(() => void dropdown(root).dispatchEvent(new Event("change", { bubbles: true })));

    await vi.waitFor(() => expect(titles(root)).toEqual(["Product Designer"]));
    expect(source(root, "thirdboard").getAttribute("aria-pressed")).toBe("true");
    expect(source(root, "fakeboard").getAttribute("aria-pressed")).toBe("false");
    expect(source(root, "otherboard").getAttribute("aria-pressed")).toBe("false");
  });

  it("shows a selection of one in the dropdown, and all sources again after choosing that", async () => {
    const root = await mount();
    click(source(root, "otherboard"));
    openFilterCard(root);
    await vi.waitFor(() => expect(dropdown(root).value).toBe("otherboard"));

    dropdown(root).value = "";
    act(() => void dropdown(root).dispatchEvent(new Event("change", { bubbles: true })));

    await vi.waitFor(() => expect(titles(root)).toHaveLength(3));
    expect(source(root, "otherboard").getAttribute("aria-pressed")).toBe("false");
  });

  it("clears the selection with reset", async () => {
    const root = await mount();
    click(source(root, "fakeboard"));
    click(source(root, "otherboard"));
    openFilterCard(root);
    await vi.waitFor(() => expect(titles(root)).toHaveLength(2));

    click([...root.querySelectorAll<HTMLButtonElement>(".filter-card button")].find((button) => button.textContent === "Reset filters") as HTMLButtonElement);

    await vi.waitFor(() => expect(titles(root)).toHaveLength(3));
    expect(source(root, "fakeboard").getAttribute("aria-pressed")).toBe("false");
    expect(source(root, "otherboard").getAttribute("aria-pressed")).toBe("false");
  });

  it("keeps the selection through a reload", async () => {
    const storage = memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }) });
    const first = await mount(storage);
    click(source(first, "fakeboard"));
    click(source(first, "thirdboard"));
    await vi.waitFor(() => expect(titles(first)).toHaveLength(2));
    render(null, first);
    first.remove();
    container = undefined;

    const second = await mount(storage);

    expect(titles(second).sort()).toEqual(["Backend Engineer", "Product Designer"]);
    expect(source(second, "fakeboard").getAttribute("aria-pressed")).toBe("true");
    expect(source(second, "thirdboard").getAttribute("aria-pressed")).toBe("true");
    expect(source(second, "otherboard").getAttribute("aria-pressed")).toBe("false");
  });

  it("still loads a single source stored by an earlier version", async () => {
    const root = await mount(memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "", source: "otherboard" } }) }));

    expect(titles(root)).toEqual(["Data Analyst"]);
    expect(source(root, "otherboard").getAttribute("aria-pressed")).toBe("true");
    expect(chips(root)).toEqual(["Remove filter: Source: Other Board"]);
  });

  it("ignores a stored source that has no jobs", async () => {
    const root = await mount(memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "", sources: ["emptyboard", "fakeboard"] } }) }));

    expect(titles(root)).toEqual(["Backend Engineer"]);
    expect(chips(root)).toEqual(["Remove filter: Source: Fake Board"]);
  });

  it("is worded in German as well", async () => {
    const root = await mount(undefined, de);
    click(source(root, "fakeboard"));
    click(source(root, "otherboard"));

    await vi.waitFor(() => expect(chips(root)).toEqual(["Filter entfernen: Quelle: Fake Board", "Filter entfernen: Quelle: Other Board"]));
    openFilterCard(root);
    const select = [...root.querySelectorAll<HTMLLabelElement>(".filter-card label")].find((label) => label.textContent?.trim().startsWith("Quelle"))?.querySelector("select");
    expect(select?.selectedOptions[0]?.textContent).toBe("2 Quellen gewählt");
  });
});

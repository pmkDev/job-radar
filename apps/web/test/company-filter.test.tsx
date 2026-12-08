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

const plugins = [fakeBoard("fakeboard", "Fake Board")];

const status: SourceStatus = { source: "fakeboard", label: "Fake Board", kind: "board", state: "ok", jobs: 9, requests: 0, pages: { cache: 0, unchanged: 0, loaded: 0, old: 0 }, bytes: 0, dropped: 0, errors: [] };

function job(nativeId: string, company: string, title: string) {
  return jobSummary({ source: "fakeboard", nativeId, company, title, url: `https://fakeboard.invalid/${nativeId}`, locations: ["Berlin"], workModel: "Hybrid", postedAt: "2026-11-30" });
}

/** Invented jobs: three at Acme Widgets, two at "Acme Widgets Inc.", one at Acmesoft, two at Globex, one at Zürich Metall. */
const result: RunResult = {
  jobs: [
    job("a1", "Acme Widgets", "Backend Engineer"),
    job("a2", "Acme Widgets", "Data Analyst"),
    job("a3", "Acme Widgets", "Product Designer"),
    job("i1", "Acme Widgets Inc.", "Site Reliability Engineer"),
    job("i2", "Acme Widgets Inc.", "Security Engineer"),
    job("s1", "Acmesoft", "Mobile Developer"),
    job("g1", "Globex", "Frontend Developer"),
    job("g2", "Globex", "QA Engineer"),
    job("z1", "Zürich Metall", "Welding Planner"),
  ],
  sources: [status],
};

let container: HTMLElement | undefined;

const everywhere = () => memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }) });

async function mount(storage: KeyValueStore = everywhere(), messages: typeof en = en): Promise<HTMLElement> {
  container = document.createElement("div");
  document.body.append(container);
  render(<App load={async () => radarView(plugins, result)} messages={messages} storage={storage} markStore={memoryMarkStore()} now={() => Date.UTC(2026, 11, 6, 12)} />, container);
  await vi.waitFor(() => expect(container?.querySelectorAll("tbody tr, p.empty").length).toBeGreaterThan(0));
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

function chips(root: HTMLElement): string[] {
  return [...root.querySelectorAll(".active-filters button")].map((chip) => chip.getAttribute("aria-label") ?? "");
}

function toggleCard(root: HTMLElement): void {
  act(() => root.querySelector<HTMLButtonElement>("button.filter-toggle")?.click());
}

function field(root: HTMLElement): HTMLInputElement {
  const found = root.querySelector<HTMLInputElement>('.filter-card input[role="combobox"]');
  if (!found) throw new Error("No company field");
  return found;
}

function type(root: HTMLElement, text: string): void {
  act(() => {
    field(root).value = text;
    field(root).dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function press(root: HTMLElement, key: string): void {
  act(() => void field(root).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
}

/** The suggestions as "name, count", in order. */
function suggestions(root: HTMLElement): string[] {
  return [...root.querySelectorAll('.filter-card [role="option"]')].map((option) => `${option.querySelector(".name")?.textContent}, ${option.querySelector(".count")?.textContent}`);
}

function suggestion(root: HTMLElement, name: string): HTMLElement {
  const found = [...root.querySelectorAll<HTMLElement>('.filter-card [role="option"]')].find((option) => option.querySelector(".name")?.textContent === name);
  if (!found) throw new Error(`No suggestion ${name}`);
  return found;
}

describe("the company filter", () => {
  it("suggests the matching companies with their job counts, most jobs first", async () => {
    const root = await mount();
    toggleCard(root);

    type(root, "acme");

    expect(suggestions(root)).toEqual(["Acme Widgets, 3", "Acme Widgets Inc., 2", "Acmesoft, 1"]);
    expect(field(root).getAttribute("aria-expanded")).toBe("true");
  });

  it("suggests nothing before the user types", async () => {
    const root = await mount();
    toggleCard(root);

    expect(suggestions(root)).toEqual([]);
    expect(field(root).getAttribute("aria-expanded")).toBe("false");
  });

  it("suggests from every loaded job, whichever list and filters are set", async () => {
    // The hidden list is empty and the filters would leave nothing, yet the field knows all companies.
    const root = await mount(memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "us", company: "Globex" }, markView: "hidden" }) }));
    expect(titles(root)).toEqual([]);
    toggleCard(root);

    type(root, "acme");

    expect(suggestions(root)).toEqual(["Acme Widgets, 3", "Acme Widgets Inc., 2", "Acmesoft, 1"]);
  });

  it("offers at most eight companies", async () => {
    const many: RunResult = { jobs: Array.from({ length: 12 }, (_, index) => job(`n${index}`, `Firm ${String.fromCharCode(65 + index)}`, `Job ${index}`)), sources: [status] };
    container = document.createElement("div");
    document.body.append(container);
    render(<App load={async () => radarView(plugins, many)} messages={en} storage={everywhere()} markStore={memoryMarkStore()} />, container);
    await vi.waitFor(() => expect(container?.querySelectorAll("tbody tr").length).toBe(12));
    toggleCard(container);

    type(container, "firm");

    expect(suggestions(container)).toHaveLength(8);
  });

  it("filters the list to the company on a click and shows it as a chip", async () => {
    const root = await mount();
    toggleCard(root);
    type(root, "glo");

    act(() => suggestion(root, "Globex").click());

    await vi.waitFor(() => expect(titles(root).sort()).toEqual(["Frontend Developer", "QA Engineer"]));
    expect(field(root).value).toBe("Globex");
    expect(suggestions(root)).toEqual([]);
    toggleCard(root);
    expect(chips(root)).toEqual(["Remove filter: Company: Globex"]);
    expect(root.querySelector("button.filter-toggle")?.getAttribute("aria-label")).toBe("Filters, 1 active");
  });

  it("filters the list on Enter: the first suggestion, or the one chosen with the arrow keys", async () => {
    const root = await mount();
    toggleCard(root);
    type(root, "acme");

    press(root, "Enter");
    await vi.waitFor(() => expect(titles(root)).toHaveLength(5));
    expect(field(root).value).toBe("Acme Widgets");

    type(root, "acme");
    press(root, "ArrowDown");
    press(root, "ArrowDown");
    expect(field(root).getAttribute("aria-activedescendant")).toBe(suggestion(root, "Acmesoft").id);
    press(root, "Enter");

    await vi.waitFor(() => expect(titles(root)).toEqual(["Mobile Developer"]));
    expect(field(root).value).toBe("Acmesoft");
  });

  it("matches the company loosely: Acme Widgets finds Acme Widgets Inc., but not Acmesoft", async () => {
    const root = await mount();
    toggleCard(root);
    type(root, "ACME widgets");

    act(() => suggestion(root, "Acme Widgets").click());

    await vi.waitFor(() => expect(titles(root).sort()).toEqual(["Backend Engineer", "Data Analyst", "Product Designer", "Security Engineer", "Site Reliability Engineer"]));
    expect(titles(root)).not.toContain("Mobile Developer");
  });

  it("finds a company typed without its accents", async () => {
    const root = await mount();
    toggleCard(root);

    type(root, "zurich");

    expect(suggestions(root)).toEqual(["Zürich Metall, 1"]);
  });

  it("says so when no loaded job has a matching company, and offers no suggestion", async () => {
    const root = await mount();
    toggleCard(root);

    type(root, "Umbrella");

    expect(suggestions(root)).toEqual([]);
    expect(root.querySelector(".filter-card .company-field")?.textContent).toContain('No loaded jobs from "Umbrella".');
    // Enter does not set a filter without a suggestion.
    press(root, "Enter");
    expect(titles(root)).toHaveLength(9);
  });

  it("removes the filter with the × of its chip", async () => {
    const root = await mount();
    toggleCard(root);
    type(root, "glo");
    act(() => suggestion(root, "Globex").click());
    await vi.waitFor(() => expect(titles(root)).toHaveLength(2));
    toggleCard(root);

    act(() => root.querySelector<HTMLButtonElement>('.active-filters button[aria-label="Remove filter: Company: Globex"]')?.click());

    await vi.waitFor(() => expect(titles(root)).toHaveLength(9));
    expect(root.querySelector(".active-filters")).toBeNull();
  });

  it("removes the filter when the field is emptied", async () => {
    const root = await mount();
    toggleCard(root);
    type(root, "glo");
    act(() => suggestion(root, "Globex").click());
    await vi.waitFor(() => expect(titles(root)).toHaveLength(2));

    type(root, "");

    await vi.waitFor(() => expect(titles(root)).toHaveLength(9));
  });

  it("is cleared by reset like any filter", async () => {
    const root = await mount();
    toggleCard(root);
    type(root, "glo");
    act(() => suggestion(root, "Globex").click());
    await vi.waitFor(() => expect(titles(root)).toHaveLength(2));

    act(() => [...root.querySelectorAll<HTMLButtonElement>(".filter-card button")].find((button) => button.textContent === "Reset filters")?.click());

    await vi.waitFor(() => expect(titles(root)).toHaveLength(9));
    expect(field(root).value).toBe("");
  });

  it("stays after a reload", async () => {
    const storage = everywhere();
    const first = await mount(storage);
    toggleCard(first);
    type(first, "glo");
    act(() => suggestion(first, "Globex").click());
    await vi.waitFor(() => expect(titles(first)).toHaveLength(2));
    render(null, first);
    first.remove();
    container = undefined;

    const second = await mount(storage);

    expect(titles(second).sort()).toEqual(["Frontend Developer", "QA Engineer"]);
    expect(chips(second)).toEqual(["Remove filter: Company: Globex"]);
    toggleCard(second);
    expect(field(second).value).toBe("Globex");
  });

  it("closes the suggestions with Esc without closing the card", async () => {
    const root = await mount();
    toggleCard(root);
    type(root, "acme");

    press(root, "Escape");

    expect(suggestions(root)).toEqual([]);
    expect(root.querySelector(".filter-card")).not.toBeNull();
  });

  it("is worded in German", async () => {
    const root = await mount(everywhere(), de);
    toggleCard(root);

    type(root, "umbrella");
    expect(root.querySelector(".filter-card .company-field")?.textContent).toContain("Keine geladenen Jobs von „umbrella“.");
    type(root, "glo");
    act(() => suggestion(root, "Globex").click());
    await vi.waitFor(() => expect(titles(root)).toHaveLength(2));
    toggleCard(root);

    expect(chips(root)).toEqual(["Filter entfernen: Firma: Globex"]);
  });
});

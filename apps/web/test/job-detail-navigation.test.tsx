// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en } from "../src/i18n/en.js";
import type { Marks } from "../src/marks.js";
import type { RadarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { jobRow } from "./support/job-rows.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { sourceLine } from "./support/radar-view.js";
import { openSettings, pressEscape } from "./support/settings-dialog.js";

/** Invented postings; the list sorts by company, so the order is Acme, Acme, Globex. */
const backend = jobRow({ id: "fakeboard:b1", title: "Backend Engineer", url: "https://fakeboard.invalid/acme/b1" });
const frontend = jobRow({ id: "fakeboard:f1", title: "Frontend Engineer", url: "https://fakeboard.invalid/acme/f1" });
const analyst = jobRow({ id: "fakeboard:a1", company: "Globex", title: "Data Analyst", url: "https://fakeboard.invalid/globex/a1" });
const view: RadarView = { rows: [backend, frontend, analyst], sources: [{ ...sourceLine("fakeboard", "ok"), jobs: 3 }] };

let container: HTMLElement | undefined;

interface Options {
  messages?: typeof en;
  /** With sources the app has the settings dialog. */
  withSettings?: boolean;
  markStore?: ReturnType<typeof memoryMarkStore>;
  markView?: string;
}

async function mount({ messages = en, withSettings = false, markStore = memoryMarkStore(), markView = "open" }: Options = {}): Promise<HTMLElement> {
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ markView, sort: { key: "title", direction: "asc" }, filters: { region: "" } }), [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) });
  const plugins = withSettings ? [fakeBoard("fakeboard", "Fake Board")] : undefined;
  render(<App load={async () => view} messages={messages} storage={storage} markStore={markStore} {...(plugins ? { plugins } : {})} now={() => Date.UTC(2026, 11, 6, 12)} />, container);
  await vi.waitFor(() => expect(container?.querySelector("tbody tr, .detail")).not.toBeNull());
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

const titles = (root: HTMLElement) => [...root.querySelectorAll("tbody tr")].map((row) => row.querySelector(".title .name")?.textContent ?? "");
const shownTitle = (root: HTMLElement) => root.querySelector(".detail h2")?.textContent;
const addressJob = () => new URLSearchParams(window.location.search).get("job");

function open(root: HTMLElement, title: string): void {
  const row = [...root.querySelectorAll<HTMLElement>("tbody tr")].find((item) => item.querySelector(".name")?.textContent === title);
  if (!row) throw new Error(`No row for ${title}`);
  act(() => row.click());
}

function press(key: string, target: EventTarget = document.body): void {
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

function button(root: HTMLElement, name: string): HTMLButtonElement {
  const found = [...root.querySelectorAll("button")].find((item) => item.textContent?.trim() === name || item.getAttribute("aria-label") === name);
  if (!found) throw new Error(`No button ${name}`);
  return found;
}

/** The browser's back button: leaves the page's history entry and tells the app. */
async function browserBack(): Promise<void> {
  await act(async () => {
    window.history.back();
    await vi.waitFor(() => expect(window.location.search).not.toContain("job="));
  });
}

const position = (root: HTMLElement) => root.querySelector(".stepper .position")?.textContent;

describe("the address", () => {
  it("holds the open posting, and a reload opens it again", async () => {
    const root = await mount();

    open(root, "Frontend Engineer");

    expect(addressJob()).toBe("fakeboard:f1");

    // A reload: the same address in a fresh page.
    render(null, root);
    root.remove();
    const reloaded = await mount();
    expect(shownTitle(reloaded)).toBe("Frontend Engineer");
  });

  it("shows the list again, and clears the address, when the posting in it is not there", async () => {
    window.history.replaceState(null, "", "/?job=fakeboard%3Agone");

    const root = await mount();

    await vi.waitFor(() => expect(titles(root)).toHaveLength(3));
    expect(addressJob()).toBeNull();
    expect(root.querySelector(".detail")).toBeNull();
  });

  it("pushes a history entry when a posting opens", async () => {
    const root = await mount();
    const before = window.history.length;

    open(root, "Backend Engineer");

    expect(window.history.length).toBe(before + 1);
  });
});

describe("leaving the page", () => {
  it("returns to the list with the browser's back button", async () => {
    const root = await mount();
    open(root, "Backend Engineer");

    await browserBack();

    await vi.waitFor(() => expect(root.querySelector(".detail")).toBeNull());
    expect(titles(root)).toEqual(["Backend Engineer", "Data Analyst", "Frontend Engineer"]);
  });

  it("opens the page again with the browser's forward button", async () => {
    const root = await mount();
    open(root, "Backend Engineer");
    await browserBack();
    await vi.waitFor(() => expect(root.querySelector(".detail")).toBeNull());

    await act(async () => {
      window.history.forward();
      await vi.waitFor(() => expect(addressJob()).toBe("fakeboard:b1"));
    });

    await vi.waitFor(() => expect(shownTitle(root)).toBe("Backend Engineer"));
  });

  it("returns to the list with Esc, going back in history", async () => {
    const root = await mount();
    const before = window.history.length;
    open(root, "Backend Engineer");

    press("Escape");

    expect(root.querySelector(".detail")).toBeNull();
    expect(titles(root)).toHaveLength(3);
    await vi.waitFor(() => expect(addressJob()).toBeNull());
    // Going back left the entry that opening pushed; a later "Back" button press does not pile up entries.
    open(root, "Backend Engineer");
    press("Escape");
    expect(window.history.length).toBeLessThanOrEqual(before + 1);
  });

  it("returns to the list with the Back button", async () => {
    const root = await mount();
    open(root, "Backend Engineer");

    act(() => button(root, "← Back").click());

    expect(root.querySelector(".detail")).toBeNull();
    await vi.waitFor(() => expect(addressJob()).toBeNull());
  });

  it("shows the list by pushing it when the page was opened from an address and not from the list", async () => {
    window.history.replaceState(null, "", "/?job=fakeboard%3Ab1");
    const root = await mount();
    const before = window.history.length;

    press("Escape");

    expect(root.querySelector(".detail")).toBeNull();
    expect(addressJob()).toBeNull();
    expect(window.history.length).toBe(before + 1);
  });

  it("ignores Esc with a modifier key held", async () => {
    const root = await mount();
    open(root, "Backend Engineer");

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", ctrlKey: true, bubbles: true }));
    });

    expect(shownTitle(root)).toBe("Backend Engineer");
  });
});

describe("with the settings dialog over the page", () => {
  it("closes only the dialog on Esc and does not step on j", async () => {
    const root = await mount({ withSettings: true });
    open(root, "Backend Engineer");
    await openSettings(root);

    press("j");
    expect(shownTitle(root)).toBe("Backend Engineer");
    act(() => pressEscape());

    await vi.waitFor(() => expect(root.querySelector(".settings-dialog")).toBeNull());
    expect(shownTitle(root)).toBe("Backend Engineer");
    press("Escape");
    expect(root.querySelector(".detail")).toBeNull();
  });
});

describe("stepping through the list", () => {
  it("shows the position and moves with the buttons, without adding history entries", async () => {
    const root = await mount();
    open(root, "Backend Engineer");
    const before = window.history.length;
    expect(position(root)).toBe("1 / 3");

    act(() => button(root, "Next job").click());

    expect(shownTitle(root)).toBe("Data Analyst");
    expect(position(root)).toBe("2 / 3");
    expect(addressJob()).toBe("fakeboard:a1");
    act(() => button(root, "Next job").click());
    expect(shownTitle(root)).toBe("Frontend Engineer");
    act(() => button(root, "Previous job").click());
    expect(shownTitle(root)).toBe("Data Analyst");
    expect(window.history.length).toBe(before);
  });

  it("leads back to the list from a stepped posting, whatever was stepped", async () => {
    const root = await mount();
    open(root, "Backend Engineer");
    press("j");
    press("j");
    expect(shownTitle(root)).toBe("Frontend Engineer");

    await browserBack();

    await vi.waitFor(() => expect(root.querySelector(".detail")).toBeNull());
    expect(titles(root)).toHaveLength(3);
  });

  it("steps with j and k and does nothing at the ends", async () => {
    const root = await mount();
    open(root, "Backend Engineer");

    press("k");
    expect(shownTitle(root)).toBe("Backend Engineer");
    expect(button(root, "Previous job").disabled).toBe(true);
    press("j");
    expect(shownTitle(root)).toBe("Data Analyst");
    press("j");
    expect(shownTitle(root)).toBe("Frontend Engineer");
    expect(button(root, "Next job").disabled).toBe(true);
    press("j");
    expect(shownTitle(root)).toBe("Frontend Engineer");
    expect(position(root)).toBe("3 / 3");
    press("k");
    expect(shownTitle(root)).toBe("Data Analyst");
  });

  it("does not step while typing", async () => {
    const markStore = memoryMarkStore({ version: 1, marks: [{ id: backend.id, kind: "applied", appliedOn: "2026-12-01", posting: backend }] } satisfies Marks);
    const root = await mount({ markStore, markView: "all" });
    open(root, "Backend Engineer");
    const date = await vi.waitFor(() => {
      const found = root.querySelector<HTMLInputElement>(".detail-card input[type=date]");
      expect(found).not.toBeNull();
      return found as HTMLInputElement;
    });

    press("j", date);

    expect(shownTitle(root)).toBe("Backend Engineer");
  });

  it("steps through the list as filtered and sorted", async () => {
    const root = await mount();
    const search = root.querySelector<HTMLInputElement>("input[type=search]");
    act(() => {
      if (search) search.value = "engineer";
      search?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    open(root, "Frontend Engineer");

    expect(position(root)).toBe("2 / 2");
    press("k");
    expect(shownTitle(root)).toBe("Backend Engineer");
  });

  it("keeps a hidden posting open, without a place in the list to step from", async () => {
    const markStore = memoryMarkStore();
    const root = await mount({ markStore });
    open(root, "Backend Engineer");

    act(() => button(root, en.marks.actionOn("hidden", backend)).click());
    await vi.waitFor(() => expect(markStore.saved.marks[0]?.kind).toBe("hidden"));

    expect(shownTitle(root)).toBe("Backend Engineer");
    expect(position(root)).toBeUndefined();
    expect(button(root, "Next job").disabled).toBe(true);
    press("j");
    expect(shownTitle(root)).toBe("Backend Engineer");
    press("Escape");
    expect(titles(root)).toEqual(["Data Analyst", "Frontend Engineer"]);
  });
});

describe("the breadcrumb", () => {
  const crumbs = (root: HTMLElement) => [...root.querySelectorAll(".breadcrumb li")].map((item) => item.textContent?.trim());

  it("reads Jobs, the list, the company and the title", async () => {
    const root = await mount();
    open(root, "Backend Engineer");

    expect(crumbs(root)).toEqual(["Jobs", "Open", "Acme Widgets", "Backend Engineer"]);
    expect(root.querySelector(".breadcrumb li[aria-current=page]")?.textContent).toBe("Backend Engineer");
    expect(root.querySelector("nav.breadcrumb")?.getAttribute("aria-label")).toBe("Breadcrumb");
  });

  it.each(["Jobs", "Open"])("returns to the list from %s", async (name) => {
    const root = await mount();
    open(root, "Backend Engineer");

    act(() => root.querySelector<HTMLButtonElement>(".breadcrumb")?.querySelectorAll("button")[name === "Jobs" ? 0 : 1]?.click());

    expect(root.querySelector(".detail")).toBeNull();
    expect(titles(root)).toHaveLength(3);
    await vi.waitFor(() => expect(addressJob()).toBeNull());
  });

  it("closes the page and sets the company filter from the company", async () => {
    const root = await mount();
    open(root, "Data Analyst");

    act(() => button(root, "Globex").click());

    expect(root.querySelector(".detail")).toBeNull();
    expect(titles(root)).toEqual(["Data Analyst"]);
    expect(root.textContent).toContain("Company: Globex");
    await vi.waitFor(() => expect(addressJob()).toBeNull());
  });
});

describe("in German", () => {
  it("words the bar in German", async () => {
    const root = await mount({ messages: de });
    open(root, "Backend Engineer");

    expect(root.querySelector("nav.breadcrumb")?.getAttribute("aria-label")).toBe("Brotkrumen");
    expect(button(root, "Nächste Stelle")).toBeDefined();
    expect(button(root, "Vorherige Stelle").disabled).toBe(true);
    expect(position(root)).toBe("1 / 3");
    expect(button(root, "Jobs")).toBeDefined();
  });
});

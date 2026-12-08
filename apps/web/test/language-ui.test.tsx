// @vitest-environment happy-dom
import { jobSummary, type RunResult } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en } from "../src/i18n/en.js";
import type { LanguageChoice } from "../src/i18n/language.js";
import { radarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import type { MarkStore } from "../src/marks-store.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const plugins = [fakeBoard("fakeboard", "Fake Board")];

const result: RunResult = {
  jobs: [
    jobSummary({ source: "fakeboard", nativeId: "a1", company: "Acme Widgets", title: "Backend Engineer", url: "https://fakeboard.invalid/a1", locations: ["Berlin"], workModel: "Hybrid", postedAt: "2026-11-30" }),
    jobSummary({ source: "fakeboard", nativeId: "g1", company: "Globex", title: "Data Analyst", url: "https://fakeboard.invalid/g1" }),
  ],
  sources: [{ source: "fakeboard", label: "Fake Board", kind: "board", state: "ok", jobs: 2, requests: 1, pages: { cache: 0, unchanged: 0, loaded: 1, old: 0 }, bytes: 0, dropped: 0, errors: [] }],
};

let container: HTMLElement | undefined;

function mount(messages: typeof en, choice: LanguageChoice = "auto", onChange: (choice: LanguageChoice) => void = () => {}, markStore: MarkStore = memoryMarkStore()): HTMLElement {
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
  });
  render(
    <App load={async () => radarView(plugins, result)} messages={messages} language={{ choice, onChange }} storage={storage} markStore={markStore} plugins={plugins} />,
    container,
  );
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

function button(root: HTMLElement, text: string): HTMLButtonElement {
  const found = [...root.querySelectorAll("button")].find((item) => (item.textContent?.trim() || item.getAttribute("aria-label") || "").startsWith(text));
  if (!found) throw new Error(`No button ${text}`);
  return found;
}

/** Opens or closes the filter card with the filter icon. */
function toggleFilters(root: HTMLElement): void {
  act(() => root.querySelector<HTMLButtonElement>("button.filter-toggle")?.click());
}

describe("the German UI", () => {
  it("shows the texts, the count and the posting dates in German", async () => {
    const root = mount(de);

    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(2));
    expect(root.querySelector(".summary")?.textContent).toBe("2 Jobs");
    expect(button(root, "Aktualisieren")).toBeTruthy();
    expect([...root.querySelectorAll("thead th")].map((th) => th.textContent?.trim().replace(/[↑↓]/, "")).slice(0, 3)).toEqual(["Firma", "Titel", "Orte"]);
    const dates = [...root.querySelectorAll("td.date")].map((cell) => cell.textContent);
    expect(dates).toEqual(["30.11.2026", "kein Datum"]);
  });

  it("words the count at the table and the filter chips in German", async () => {
    const root = mount(de);
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(2));
    expect(root.querySelector(".summary")?.textContent).toBe("2 Jobs");
    toggleFilters(root);

    const select = [...root.querySelectorAll("label")].find((label) => label.textContent?.startsWith("Arbeitsmodell"))?.querySelector("select");
    select!.value = "hybrid";
    select!.dispatchEvent(new Event("change", { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector(".summary")?.textContent).toBe("1 von 2 Jobs"));
    toggleFilters(root);
    const chip = root.querySelector(".active-filters button");
    expect(chip?.textContent?.trim()).toBe("Arbeitsmodell: Hybrid ×");
    expect(chip?.getAttribute("aria-label")).toBe("Filter entfernen: Arbeitsmodell: Hybrid");
  });

  it("translates the region and role choices", async () => {
    const root = mount(de);
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(2));
    toggleFilters(root);

    const regions = [...root.querySelectorAll(".filters select")].find((select) => select.parentElement?.textContent?.startsWith("Region"));
    expect([...(regions?.querySelectorAll("option") ?? [])].map((option) => option.textContent)).toContain("DACH oder remote (Europa oder weltweit)");
    expect([...root.querySelectorAll(".chips .chip")].map((chip) => chip.textContent)).toContain("Machine Learning und KI");
  });
});

describe("the hint at the posting age filter", () => {
  it.each([
    [en, "Jobs without a posting date stay in the list with every setting."],
    [de, "Jobs ohne Veröffentlichungsdatum bleiben bei jeder Einstellung in der Liste."],
  ])("is shown and describes the filter", async (messages, hint) => {
    const root = mount(messages);
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(2));
    toggleFilters(root);

    const select = root.querySelector("select[aria-describedby]");
    const hintId = select?.getAttribute("aria-describedby");
    expect(hintId).toBeTruthy();
    expect(root.querySelector(`[id="${hintId}"]`)?.textContent).toBe(hint);
    // The hint describes the select; it is not part of the label that names it.
    expect(select?.closest("label")?.textContent).not.toContain(hint);
  });
});

describe("the language switch in the settings", () => {
  it("offers the browser's language and every dictionary, and reports the choice", async () => {
    const onChange = vi.fn<(choice: LanguageChoice) => void>();
    const root = mount(en, "auto", onChange);
    button(root, "Settings").click();
    await vi.waitFor(() => expect(root.querySelector("section.settings")).not.toBeNull());

    const select = root.querySelector<HTMLSelectElement>(".settings .language select");
    expect(select?.value).toBe("auto");
    expect([...(select?.options ?? [])].map((option) => [option.value, option.textContent])).toEqual([
      ["auto", "Same as the browser"],
      ["en", "English"],
      ["de", "Deutsch"],
    ]);
    select!.value = "de";
    select!.dispatchEvent(new Event("change", { bubbles: true }));
    expect(onChange).toHaveBeenCalledWith("de");
  });

  it("shows the chosen language selected, with German texts", async () => {
    const root = mount(de, "de");
    button(root, "Einstellungen").click();
    await vi.waitFor(() => expect(root.querySelector("section.settings")).not.toBeNull());

    expect(root.querySelector<HTMLSelectElement>(".settings .language select")?.value).toBe("de");
    expect(root.querySelector(".settings .language")?.textContent).toContain("Sprache");
  });
});

/** Renders the same app again with other messages, as the language switch does. */
function switchTo(root: HTMLElement, messages: typeof en, markStore: MarkStore): void {
  const storage = memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }), [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) });
  render(<App load={async () => radarView(plugins, result)} messages={messages} language={{ choice: "de", onChange: () => {} }} storage={storage} markStore={markStore} plugins={plugins} />, root);
}

describe("switching the language while the app runs", () => {
  it("does not read the marks again", async () => {
    const store = memoryMarkStore();
    const load = vi.spyOn(store, "load");
    const root = mount(en, "auto", () => {}, store);
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(2));
    expect(load).toHaveBeenCalledTimes(1);

    switchTo(root, de, store);
    await vi.waitFor(() => expect(root.querySelector(".summary")?.textContent).toBe("2 Jobs"));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("words a notice that is already shown in the new language", async () => {
    const unreadable: MarkStore = {
      load: () => Promise.reject(new Error("damaged")),
      save: async () => {},
    };
    const root = mount(en, "auto", () => {}, unreadable);
    await vi.waitFor(() => expect(root.querySelector(".problem")?.textContent).toBe("Your marks could not be read and stay untouched: damaged"));

    switchTo(root, de, unreadable);
    await vi.waitFor(() => expect(root.querySelector(".problem")?.textContent).toBe("Deine Markierungen konnten nicht gelesen werden und bleiben unverändert: damaged"));
  });
});

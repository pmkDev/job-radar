// @vitest-environment happy-dom
import { applicationStoreOn, memoryDocumentStore, type ApplicationStore, type SourcePlugin } from "@job-radar/core";
import type { CompanyEntry } from "@job-radar/sources";
import { render, type ComponentProps } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en } from "../src/i18n/en.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import { radarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY, type KeyValueStore } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { KEY, keyedAggregator } from "./support/keyed-plugin.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { openSettings, pressEscape } from "./support/settings-dialog.js";

const board = fakeBoard("fakeboard", "Fake Board", { settings: { maxAgeDays: { default: 30, max: 90 }, maxPages: { default: 10, max: 20 } } });
const shady = fakeBoard("shady", "Shady Board", { official: false });
const keyed = keyedAggregator("keyed", "Keyed");
const optional = keyedAggregator("optional", "Optional Site", { credentials: [{ id: "main", label: "Optional key", envVar: "JOB_RADAR_OPTIONAL_API_KEY", required: false, howToGetUrl: "https://optional.invalid/key", hint: "Raises the rate limit." }] });
const closed = keyedAggregator("closed", "Closed Source", { cors: false, official: false });
const plugins: SourcePlugin[] = [board, shady, keyed, optional, closed];
const starter: CompanyEntry[] = [{ system: "fakeboard", slug: "globex", name: "Globex" }];

let container: HTMLElement | undefined;

function storage(extra: Record<string, string> = {}): KeyValueStore & { values: Map<string, string> } {
  return memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }), [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }), ...extra });
}

async function mount(options: { applicationStore?: ApplicationStore; messages?: typeof en; storage?: KeyValueStore; withPlugins?: boolean; sources?: SourcePlugin[]; language?: ComponentProps<typeof App>["language"] } = {}): Promise<HTMLElement> {
  container = document.createElement("div");
  document.body.append(container);
  render(
    <App
      load={async () => radarView(options.sources ?? plugins, { jobs: [], sources: [] })}
      messages={options.messages ?? en}
      storage={options.storage ?? storage()}
      markStore={memoryMarkStore()}
      starterCompanies={starter}
      {...(options.withPlugins === false ? {} : { plugins: options.sources ?? plugins })}
      {...(options.applicationStore ? { applicationStore: options.applicationStore } : {})}
      {...(options.language ? { language: options.language } : {})}
    />,
    container,
  );
  await vi.waitFor(() => expect(container?.querySelector("h1")).not.toBeNull());
  return container;
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
});

const dialogOf = (root: HTMLElement) => root.querySelector<HTMLElement>(".settings-dialog");
const sectionNames = (root: HTMLElement) => [...(dialogOf(root)?.querySelectorAll("nav button") ?? [])].map((item) => item.textContent);
const press = (root: HTMLElement, label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.trim() === label)!.click();

async function search(root: HTMLElement, text: string): Promise<void> {
  const field = dialogOf(root)!.querySelector<HTMLInputElement>(".dialog-search")!;
  field.value = text;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await vi.waitFor(() => expect(field.value).toBe(text));
}

describe("opening and closing", () => {
  it("opens on Appearance from Settings and on Companies from Companies", async () => {
    const root = await mount();

    await openSettings(root);
    expect(dialogOf(root)?.querySelector("section")?.getAttribute("data-section")).toBe("appearance");
    pressEscape();
    await vi.waitFor(() => expect(dialogOf(root)).toBeNull());

    await openSettings(root, "companies");
    expect(dialogOf(root)?.querySelector("section")?.getAttribute("data-section")).toBe("companies");
    expect(dialogOf(root)?.textContent).toContain("Globex");
  });

  it("closes with Esc, with the close button and with a click beside it, and not with a click inside", async () => {
    const root = await mount();
    const dialog = await openSettings(root);

    dialog.click();
    dialog.querySelector<HTMLElement>(".dialog-content")!.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(dialogOf(root)).not.toBeNull();

    root.querySelector<HTMLElement>(".dialog-backdrop")!.click();
    await vi.waitFor(() => expect(dialogOf(root)).toBeNull());

    await openSettings(root);
    pressEscape();
    await vi.waitFor(() => expect(dialogOf(root)).toBeNull());

    await openSettings(root);
    dialogOf(root)!.querySelector<HTMLButtonElement>('button[aria-label="Close settings"]')!.click();
    await vi.waitFor(() => expect(dialogOf(root)).toBeNull());
  });

  it("is not closed by a press that starts inside it and ends on the backdrop, as when text is selected", async () => {
    const root = await mount();
    const dialog = await openSettings(root);
    const backdrop = root.querySelector<HTMLElement>(".dialog-backdrop")!;

    dialog.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    backdrop.click();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(dialogOf(root)).not.toBeNull();
  });

  it("has only Appearance, Companies and Data and privacy, and no Settings button, without sources", async () => {
    const root = await mount({ withPlugins: false });
    expect([...root.querySelectorAll(".sidebar .bottom .label")].map((item) => item.textContent)).toEqual(["Companies"]);

    await openSettings(root, "companies");

    expect(sectionNames(root)).toEqual(["Appearance", "Companies", "Data and privacy"]);
    [...(dialogOf(root)?.querySelectorAll<HTMLButtonElement>("nav button") ?? [])].find((item) => item.textContent === "Data and privacy")!.click();
    await vi.waitFor(() => expect(dialogOf(root)?.querySelector(".privacy-page")).not.toBeNull());
  });
});

describe("the sections", () => {
  it("lists the sections and shows one at a time", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "sources");

    expect(sectionNames(root)).toEqual(["Appearance", "Sources", "API keys", "AI providers", "AI tasks", "Risk weights", "Companies", "Data & setup", "Data and privacy"]);
    expect(dialog.querySelectorAll("section.settings-section")).toHaveLength(1);
    expect(dialog.querySelector("h3")?.textContent).toBe("Sources");
    expect(dialog.querySelector('nav [aria-current="true"]')?.textContent).toBe("Sources");
  });

  it("narrows the list of sections by the search field, by name, by what is inside and by keyword", async () => {
    const root = await mount();
    await openSettings(root);

    await search(root, "password");
    await vi.waitFor(() => expect(sectionNames(root)).toEqual(["API keys"]));
    // The shown section follows when the chosen one drops out.
    expect(dialogOf(root)?.querySelector("section")?.getAttribute("data-section")).toBe("keys");

    await search(root, "globex");
    await vi.waitFor(() => expect(sectionNames(root)).toEqual(["Companies"]));

    await search(root, "shady");
    await vi.waitFor(() => expect(sectionNames(root)).toEqual(["Sources"]));

    await search(root, "colour dark");
    await vi.waitFor(() => expect(sectionNames(root)).toEqual(["Appearance"]));

    await search(root, "zzz");
    await vi.waitFor(() => expect(dialogOf(root)?.textContent).toContain("No settings match."));
    expect(sectionNames(root)).toEqual([]);

    await search(root, "");
    await vi.waitFor(() => expect(sectionNames(root)).toHaveLength(9));
  });

  it("searches in German, with and without umlauts", async () => {
    const root = await mount({ messages: de });
    await openSettings(root, "appearance", de);

    await search(root, "schlüssel");
    await vi.waitFor(() => expect(sectionNames(root)).toEqual(["API-Schlüssel", "KI-Anbieter", "Daten und Datenschutz"]));
    await search(root, "schluessel");
    await vi.waitFor(() => expect(sectionNames(root)).toEqual([]));
    await search(root, "schlussel");
    await vi.waitFor(() => expect(sectionNames(root)).toEqual(["API-Schlüssel", "KI-Anbieter", "Daten und Datenschutz"]));
  });
});

describe("accessibility", () => {
  it("is a labelled modal dialog, takes focus when it opens and gives it back when it closes", async () => {
    const root = await mount();
    const opener = [...root.querySelectorAll<HTMLButtonElement>(".sidebar button")].find((item) => item.textContent?.includes("Settings"))!;
    opener.focus();
    const dialog = await openSettings(root);

    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(root.querySelector(`[id="${dialog.getAttribute("aria-labelledby")}"]`)?.textContent).toBe("Settings");
    expect(dialog.contains(document.activeElement)).toBe(true);

    pressEscape();
    await vi.waitFor(() => expect(dialogOf(root)).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  it("keeps Tab inside: from the last control to the first and back", async () => {
    const root = await mount();
    const dialog = await openSettings(root);
    const focusable = [...dialog.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])')];
    const [first, last] = [focusable[0]!, focusable[focusable.length - 1]!];

    last.focus();
    last.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(first);

    first.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(last);
  });

  it("brings focus back into the dialog when something outside takes it", async () => {
    const root = await mount();
    const dialog = await openSettings(root);

    root.querySelector<HTMLElement>(".sidebar button")!.focus();

    await vi.waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  });

  it("makes every source a named switch and the colour scheme a radio group", async () => {
    const root = await mount();
    const sources = await openSettings(root, "sources");
    const switches = [...sources.querySelectorAll<HTMLInputElement>('[role="switch"]')];

    expect(switches).toHaveLength(plugins.length);
    for (const toggle of switches) {
      const name = root.querySelector(`[id="${toggle.getAttribute("aria-labelledby")}"]`)?.textContent ?? "";
      expect(name).toContain(plugins.find((plugin) => name.startsWith(plugin.label))?.label ?? "no such source");
    }
    expect(sources.querySelector<HTMLInputElement>('[data-source="shady"] [role="switch"]')?.checked).toBe(false);
    expect(sources.querySelector<HTMLInputElement>('[data-source="fakeboard"] [role="switch"]')?.checked).toBe(true);

    [...sources.querySelectorAll<HTMLButtonElement>("nav button")].find((item) => item.textContent === "Appearance")!.click();
    await vi.waitFor(() => expect(sources.querySelectorAll('[role="radiogroup"] [role="radio"]')).toHaveLength(4));
  });
});

describe("sources", () => {
  it("groups job boards and job sites, each with a one-line explanation", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "sources");

    const groups = [...dialog.querySelectorAll("section.source-group")];
    expect(groups.map((group) => group.querySelector("h4")?.textContent)).toEqual(["Job boards", "Job sites"]);
    expect(groups[0]?.textContent).toContain("They ask the job boards of the companies on your list.");
    expect(groups[1]?.textContent).toContain("They search whole markets, not only your companies.");
    expect([...groups[0]!.querySelectorAll("[data-source]")].map((row) => row.getAttribute("data-source"))).toEqual(["fakeboard", "shady"]);
    expect([...groups[1]!.querySelectorAll("[data-source]")].map((row) => row.getAttribute("data-source"))).toEqual(["keyed", "optional", "closed"]);
  });

  it("shows the badges of a source: unofficial, desktop only, key needed", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "sources");
    const tags = (id: string) => [...dialog.querySelectorAll(`[data-source="${id}"] .tag`)].map((tag) => tag.textContent);

    expect(tags("fakeboard")).toEqual([]);
    expect(tags("shady")).toEqual(["unofficial"]);
    expect(tags("keyed")).toEqual(["key needed"]);
    expect(tags("optional")).toEqual([]);
    expect(tags("closed")).toEqual(["unofficial", "desktop only", "key needed"]);
  });

  it("summarises the limits of a source in one line, with the defaults and with the user's values", async () => {
    const root = await mount({ storage: storage({ [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true, freshnessHours: { fakeboard: 12 }, sourceSettings: { fakeboard: { maxPages: 3 } } }) }) });
    const dialog = await openSettings(root, "sources");

    expect(dialog.querySelector('[data-source="fakeboard"]')?.textContent).toContain("reloads after 12 h · max 30 days · 3 pages");
    // A source without limits of its own names only what it has: the freshness window of its kind.
    expect(dialog.querySelector('[data-source="shady"]')?.textContent).toContain("reloads after 6 h");
    expect(dialog.querySelector('[data-source="keyed"]')?.textContent).toContain("reloads after 2 h");
    expect(dialog.querySelector('[data-source="shady"]')?.textContent).not.toContain("max ");
  });

  it("words the summary of the limits in German", async () => {
    const root = await mount({ messages: de });
    const dialog = await openSettings(root, "sources", de);

    expect(dialog.querySelector('[data-source="fakeboard"]')?.textContent).toContain("lädt nach 6 Std. neu · max. 30 Tage · 10 Seiten");
    expect(dialog.textContent).toContain("Firmen-Jobbörsen");
  });

  it("hides the fields of a source until Adjust is pressed, and updates the summary when a value is set", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "sources");
    expect(dialog.querySelector('[aria-label="Page limit: Fake Board"]')).toBeNull();

    const adjust = dialog.querySelector<HTMLButtonElement>('button[aria-label="Adjust: Fake Board"]')!;
    expect(adjust.getAttribute("aria-expanded")).toBe("false");
    adjust.click();
    await vi.waitFor(() => expect(dialog.querySelector('[aria-label="Page limit: Fake Board"]')).not.toBeNull());
    expect(adjust.getAttribute("aria-expanded")).toBe("true");

    const pages = dialog.querySelector<HTMLInputElement>('[aria-label="Page limit: Fake Board"]')!;
    pages.value = "4";
    pages.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.waitFor(() => expect(dialog.querySelector('[data-source="fakeboard"]')?.textContent).toContain("4 pages"));

    adjust.click();
    await vi.waitFor(() => expect(dialog.querySelector('[aria-label="Page limit: Fake Board"]')).toBeNull());
  });

  it("rejects a number above the limit of the source with a message and resets the field", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "sources");
    dialog.querySelector<HTMLButtonElement>('button[aria-label="Adjust: Fake Board"]')!.click();
    await vi.waitFor(() => expect(dialog.querySelector('[aria-label="Maximum age (days): Fake Board"]')).not.toBeNull());
    const age = dialog.querySelector<HTMLInputElement>('[aria-label="Maximum age (days): Fake Board"]')!;

    age.value = "91";
    age.dispatchEvent(new Event("change", { bubbles: true }));

    await vi.waitFor(() => expect(dialog.querySelector('[role="alert"]')?.textContent).toBe("Maximum age (days) must be a whole number from 0 to 90."));
    expect(age.value).toBe("");
  });

  it("shows the notice of a source in its row", async () => {
    const root = await mount({ sources: [fakeBoard("recruitee", "Recruitee"), board] });
    const dialog = await openSettings(root, "sources");

    expect(dialog.querySelector('[data-source="recruitee"] .notice')?.textContent).toContain("Stops working on 10 Feb 2027");
    expect(dialog.querySelector('[data-source="fakeboard"] .notice')).toBeNull();
  });
});

describe("API keys", () => {
  it("shows per key its state: saved, required or optional", async () => {
    const root = await mount({ storage: storage({ [KEYS_STORAGE_KEY]: JSON.stringify({ JOB_RADAR_KEYED_API_KEY: KEY }) }) });
    const dialog = await openSettings(root, "keys");
    const state = (envVar: string) => dialog.querySelector(`[data-key="${envVar}"] .tag`)?.textContent;

    expect(state("JOB_RADAR_KEYED_API_KEY")).toBe("saved");
    expect(state("JOB_RADAR_OPTIONAL_API_KEY")).toBe("optional");
    expect(state("JOB_RADAR_CLOSED_API_KEY")).toBe("required");
    expect(dialog.innerHTML).not.toContain(KEY);
  });

  it("offers Remove only for a saved key, and a link to where to get it that opens in a new tab", async () => {
    const root = await mount({ storage: storage({ [KEYS_STORAGE_KEY]: JSON.stringify({ JOB_RADAR_KEYED_API_KEY: KEY }) }) });
    const dialog = await openSettings(root, "keys");
    const row = (envVar: string) => dialog.querySelector(`[data-key="${envVar}"]`)!;
    const buttons = (envVar: string) => [...row(envVar).querySelectorAll("button")].map((item) => item.textContent);

    expect(buttons("JOB_RADAR_KEYED_API_KEY")).toEqual(["Save key", "Remove key"]);
    expect(buttons("JOB_RADAR_OPTIONAL_API_KEY")).toEqual(["Save key"]);
    const link = row("JOB_RADAR_OPTIONAL_API_KEY").querySelector("a")!;
    expect(link.textContent).toBe("Where to get it?");
    expect(link.getAttribute("href")).toBe("https://optional.invalid/key");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(row("JOB_RADAR_OPTIONAL_API_KEY").querySelector('input[type="password"]')).not.toBeNull();
  });

  it("marks the key of a desktop-only source as such, without a field", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "keys");

    const row = dialog.querySelector('[data-key="JOB_RADAR_CLOSED_API_KEY"]')!;
    expect(row.textContent).toContain("Only in the desktop app or CLI");
    expect(row.querySelector("input, a")).toBeNull();
  });

  it("saves a key typed into its field and empties the field", async () => {
    const store = storage();
    const root = await mount({ storage: store });
    const dialog = await openSettings(root, "keys");
    const form = dialog.querySelector('form[data-key="JOB_RADAR_OPTIONAL_API_KEY"]')!;
    const field = form.querySelector<HTMLInputElement>('input[type="password"]')!;

    field.value = KEY;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(field.value).toBe(KEY));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

    await vi.waitFor(() => expect(JSON.parse(store.values.get(KEYS_STORAGE_KEY) ?? "{}")).toEqual({ JOB_RADAR_OPTIONAL_API_KEY: KEY }));
    await vi.waitFor(() => expect(dialog.querySelector('[data-key="JOB_RADAR_OPTIONAL_API_KEY"] .tag')?.textContent).toBe("saved"));
    expect(field.value).toBe("");
  });
});

describe("appearance and data", () => {
  it("changes the language with the select under Appearance", async () => {
    const onChange = vi.fn();
    const root = await mount({ language: { choice: "auto", onChange } });
    const dialog = await openSettings(root);

    const select = dialog.querySelector<HTMLSelectElement>("select")!;
    select.value = "de";
    select.dispatchEvent(new Event("change", { bubbles: true }));

    expect(onChange).toHaveBeenCalledWith("de");
  });

  it("has the settings file and the setup assistant under Data & setup", async () => {
    const root = await mount();
    const dialog = await openSettings(root, "data");

    const labels = [...dialog.querySelectorAll("button, label.file-button")].map((item) => item.textContent?.trim());
    expect(labels).toEqual(expect.arrayContaining(["Export settings", "Import settings", "Run the setup again"]));
    press(root, "Run the setup again");
    await vi.waitFor(() => expect(root.querySelector("section.setup")).not.toBeNull());
    expect(dialogOf(root)).toBeNull();
  });
});

describe("the no-answer period", () => {
  const field = (root: HTMLElement) => root.querySelector<HTMLInputElement>('[data-section="applications"] input[aria-label="Days until no answer"]')!;
  const enter = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const stored = (kept: ReturnType<typeof storage>) => JSON.parse(kept.values.get(SETTINGS_STORAGE_KEY) ?? "{}").noAnswerDays;

  it("is a section only where there is an application log", async () => {
    const without = await mount();
    await openSettings(without, "sources");
    expect(sectionNames(without)).not.toContain("Applications");
  });

  it("starts at 30 days and is kept with the other settings", async () => {
    const kept = storage();
    const root = await mount({ storage: kept, applicationStore: applicationStoreOn(memoryDocumentStore()) });
    await openSettings(root, "applications");
    expect(field(root).value).toBe("30");

    enter(field(root), "45");
    await vi.waitFor(() => expect(stored(kept)).toBe(45));
    expect(JSON.parse(kept.values.get(SETTINGS_STORAGE_KEY) ?? "{}").setupDone).toBe(true);
  });

  it.each(["0", "-7", "2.5"])("accepts only a positive whole number of days, not %s", async (typed) => {
    const kept = storage({ [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true, noAnswerDays: 21 }) });
    const root = await mount({ storage: kept, applicationStore: applicationStoreOn(memoryDocumentStore()) });
    await openSettings(root, "applications");

    enter(field(root), typed);

    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toBe("Days until no answer must be a whole number of at least 1."));
    expect(field(root).value).toBe("21");
    expect(stored(kept)).toBe(21);
  });

  it("goes back to 30 days when the field is emptied", async () => {
    const kept = storage({ [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true, noAnswerDays: 21 }) });
    const root = await mount({ storage: kept, applicationStore: applicationStoreOn(memoryDocumentStore()) });
    await openSettings(root, "applications");

    enter(field(root), "");

    await vi.waitFor(() => expect(stored(kept)).toBe(30));
  });

  it("is found by search in German", async () => {
    const root = await mount({ messages: de, applicationStore: applicationStoreOn(memoryDocumentStore()) });
    await openSettings(root, "appearance", de);
    const input = dialogOf(root)!.querySelector<HTMLInputElement>('input[type="search"]')!;
    input.value = "überfällig";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(sectionNames(root)).toEqual(["Bewerbungen"]));
  });
});

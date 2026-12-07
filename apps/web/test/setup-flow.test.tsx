// @vitest-environment happy-dom
import { memoryCacheStore, type CacheStore, type SourcePlugin } from "@job-radar/core";
import type { CompanyEntry } from "@job-radar/sources";
import { IDBFactory } from "fake-indexeddb";
import { render, type ComponentProps } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en } from "../src/i18n/en.js";
import { indexedDbCacheStore } from "../src/indexeddb-cache-store.js";
import { keyTester, type KeyTester } from "../src/key-tester.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import { loadRadar, radarView, type RadarView } from "../src/radar.js";
import { radarOptionsOf, SETTINGS_STORAGE_KEY, type RunSettings } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY, type KeyValueStore } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { KEY, keyedAggregator, keyedTransport, OTHER_KEY } from "./support/keyed-plugin.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const VAR = "JOB_RADAR_KEYED_API_KEY";
const board = fakeBoard("fakeboard", "Fake Board");
const unofficial = fakeBoard("shady", "Shady Board", { official: false });
const keyed = keyedAggregator("keyed", "Keyed");
const closed = keyedAggregator("closed", "Closed Source", { cors: false, official: false });
const plugins: SourcePlugin[] = [board, unofficial, keyed, closed];

const empty = (): Promise<RadarView> => Promise.resolve(radarView(plugins, { jobs: [], sources: [] }));

let container: HTMLElement | undefined;

function mount(options: { starterCompanies?: { system: string; slug: string }[]; storage?: KeyValueStore; testKey?: KeyTester; reach?: "browser" | "any"; messages?: typeof en; load?: ComponentProps<typeof App>["load"]; saveFile?: (name: string, text: string) => void } = {}): HTMLElement {
  container = document.createElement("div");
  document.body.append(container);
  const storage = options.storage ?? memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }) });
  render(
    <App
      load={options.load ?? empty}
      messages={options.messages ?? en}
      storage={storage}
      markStore={memoryMarkStore()}
      plugins={plugins}
      starterCompanies={options.starterCompanies ?? []}
      {...(options.testKey ? { testKey: options.testKey } : {})}
      {...(options.reach ? { reach: options.reach } : {})}
      {...(options.saveFile ? { saveFile: options.saveFile } : {})}
    />,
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
  const buttons = [...root.querySelectorAll("button")];
  // A button named exactly `text` wins over one whose name only starts with it ("Skip" and "Skip setup").
  const found = buttons.find((item) => item.textContent?.trim() === text) ?? buttons.find((item) => item.textContent?.trim().startsWith(text));
  if (!found) throw new Error(`No button ${text}`);
  return found;
}

function type(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function submit(form: Element | null): void {
  form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

/** Goes from the sources step of the assistant to the key step of the keyed source. */
async function toKeyStep(root: HTMLElement): Promise<void> {
  await vi.waitFor(() => expect(root.querySelector("section.setup")).not.toBeNull());
  button(root, "Continue").click();
  await vi.waitFor(() => expect(root.querySelector(".setup-key")).not.toBeNull());
}

async function enterKey(root: HTMLElement, value: string): Promise<void> {
  type(root.querySelector<HTMLInputElement>('.setup-key input[type="password"]')!, value);
  await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('.setup-key input[type="password"]')?.value).toBe(value));
  submit(root.querySelector(".setup-key"));
}

const works: KeyTester = async () => ({ result: "works" });

describe("setup assistant on first start", () => {
  it("appears on the first start, with the official sources on and the unofficial ones off and explained", async () => {
    const root = mount();

    await vi.waitFor(() => expect(root.querySelector("section.setup")).not.toBeNull());
    const boxes = [...root.querySelectorAll<HTMLInputElement>(".setup-sources input")];
    expect(boxes.map((box) => box.checked)).toEqual([true, false, true, false]);
    expect(root.querySelector(".setup-sources")?.textContent).toContain("Shady Board (unofficial)");
    expect(root.textContent).toContain("Unofficial ones are off because they use an API that may change or stop working");
    expect(root.querySelector(".setup-sources")?.textContent).toContain("browsers cannot call this source");
  });

  it("is framed as a one-time setup, says how to move settings to another device, and can be skipped from the top", async () => {
    const root = mount();

    await vi.waitFor(() => expect(root.querySelector("section.setup")).not.toBeNull());
    const setup = root.querySelector("section.setup")!;
    expect(setup.querySelector(".setup-badge")?.textContent).toBe("One-time setup");
    expect(setup.textContent).toContain("export them in Settings and import the file there");
    expect(setup.textContent).toContain("API keys are never exported");
    // The way out is in the banner above the first step, not below the last one.
    expect(setup.querySelector(".setup-banner button")?.textContent).toBe("Skip setup");
  });

  it("words the frame, the export hint and the skip button in German", async () => {
    const root = mount({ messages: de });

    await vi.waitFor(() => expect(root.querySelector("section.setup")).not.toBeNull());
    const setup = root.querySelector("section.setup")!;
    expect(setup.querySelector(".setup-badge")?.textContent).toBe("Einmalige Einrichtung");
    expect(setup.textContent).toContain("API-Schlüssel werden nie exportiert");
    expect(setup.querySelector(".setup-banner button")?.textContent).toBe("Einrichtung überspringen");
  });

  it("does not appear on a later start, and not for an app without sources", async () => {
    const storage = memoryStorage();
    const first = mount({ storage });
    await vi.waitFor(() => expect(first.querySelector("section.setup")).not.toBeNull());
    button(first, "Skip setup").click();
    await vi.waitFor(() => expect(first.querySelector("section.setup")).toBeNull());
    render(null, first);
    first.remove();

    const second = mount({ storage });
    await vi.waitFor(() => expect(second.querySelector("h1")).not.toBeNull());
    expect(second.querySelector("section.setup")).toBeNull();
  });

  it("can be reopened from the settings", async () => {
    const storage = memoryStorage({ [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) });
    const root = mount({ storage });
    await vi.waitFor(() => expect(root.querySelector("h1")).not.toBeNull());
    expect(root.querySelector("section.setup")).toBeNull();

    button(root, "Settings").click();
    await vi.waitFor(() => expect(root.querySelector("section.settings")).not.toBeNull());
    button(root, "Run the setup again").click();

    await vi.waitFor(() => expect(root.querySelector("section.setup")).not.toBeNull());
  });

  it("asks for at least one source", async () => {
    const root = mount();
    await vi.waitFor(() => expect(root.querySelector("section.setup")).not.toBeNull());
    for (const box of root.querySelectorAll<HTMLInputElement>(".setup-sources input:checked")) box.click();
    await vi.waitFor(() => expect([...root.querySelectorAll<HTMLInputElement>(".setup-sources input")].some((box) => box.checked)).toBe(false));

    button(root, "Continue").click();

    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toBe("Choose at least one source."));
  });
});

describe("setup flow: skip, test success, test failure, summary", () => {
  it("skips a key and still finishes with the chosen sources", async () => {
    const storage = memoryStorage();
    const root = mount({ storage });
    await toKeyStep(root);
    expect(root.querySelector(".setup-key")?.textContent).toContain("Where Keyed hands out keys.");
    expect(root.querySelector<HTMLAnchorElement>(".setup-key a")?.href).toBe("https://keyed.invalid/key");

    button(root, "Skip").click();
    await vi.waitFor(() => expect(root.textContent).toContain("Your companies"));
    button(root, "Skip").click();
    await vi.waitFor(() => expect(root.textContent).toContain("Keyed key: skipped"));
    expect(root.textContent).toContain("Sources: Fake Board, Keyed");
    expect(root.textContent).toContain("Companies: no list imported.");
    button(root, "Done").click();

    await vi.waitFor(() => expect(root.querySelector("section.setup")).toBeNull());
    expect(JSON.parse(storage.values.get(SETTINGS_STORAGE_KEY) ?? "{}")).toMatchObject({ sources: ["fakeboard", "keyed"], setupDone: true });
    expect(storage.values.has(KEYS_STORAGE_KEY)).toBe(false);
  });

  it("tests a key, reports that it works and saves it", async () => {
    const storage = memoryStorage();
    const testKey = vi.fn<KeyTester>(works);
    const root = mount({ storage, testKey });
    await toKeyStep(root);

    await enterKey(root, KEY);

    await vi.waitFor(() => expect(root.textContent).toContain("Your companies"));
    expect(testKey).toHaveBeenCalledTimes(1);
    expect(testKey.mock.calls[0]?.slice(1)).toEqual(["main", KEY, {}]);
    button(root, "Skip").click();
    await vi.waitFor(() => expect(root.textContent).toContain("Keyed key: saved, the test request worked"));
    button(root, "Done").click();
    await vi.waitFor(() => expect(root.querySelector("section.setup")).toBeNull());
    expect(JSON.parse(storage.values.get(KEYS_STORAGE_KEY) ?? "{}")).toEqual({ [VAR]: KEY });
  });

  it("reports a failed test and lets the user try again with another key", async () => {
    const storage = memoryStorage();
    const testKey = vi.fn<KeyTester>(async (_plugin, _id, value) => (value === KEY ? { result: "failed", message: "Keyed answered with HTTP 401" } : { result: "works" }));
    const root = mount({ storage, testKey });
    await toKeyStep(root);

    await enterKey(root, KEY);
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toBe("The test failed: Keyed answered with HTTP 401"));
    expect(root.textContent).not.toContain(KEY);
    button(root, "Try again").click();
    await vi.waitFor(() => expect(root.querySelector('.setup-key input[type="password"]')).not.toBeNull());
    await enterKey(root, OTHER_KEY);

    await vi.waitFor(() => expect(root.textContent).toContain("Your companies"));
    button(root, "Skip").click();
    await vi.waitFor(() => expect(root.textContent).toContain("Keyed key: saved, the test request worked"));
    button(root, "Done").click();
    await vi.waitFor(() => expect(root.querySelector("section.setup")).toBeNull());
    expect(JSON.parse(storage.values.get(KEYS_STORAGE_KEY) ?? "{}")).toEqual({ [VAR]: OTHER_KEY });
  });

  it("can save a key whose test failed, or skip it", async () => {
    const failing: KeyTester = async () => ({ result: "failed", message: "HTTP 401" });
    const kept = memoryStorage();
    const first = mount({ storage: kept, testKey: failing });
    await toKeyStep(first);
    await enterKey(first, KEY);
    await vi.waitFor(() => expect(button(first, "Save anyway")).toBeDefined());
    button(first, "Save anyway").click();
    await vi.waitFor(() => expect(first.textContent).toContain("Your companies"));
    button(first, "Skip").click();
    await vi.waitFor(() => expect(first.textContent).toContain("Keyed key: saved, not confirmed by a test"));
    button(first, "Done").click();
    await vi.waitFor(() => expect(kept.values.has(KEYS_STORAGE_KEY)).toBe(true));
    render(null, first);
    first.remove();

    const dropped = memoryStorage();
    const second = mount({ storage: dropped, testKey: failing });
    await toKeyStep(second);
    await enterKey(second, KEY);
    await vi.waitFor(() => expect(button(second, "Save anyway")).toBeDefined());
    button(second, "Skip").click();
    await vi.waitFor(() => expect(second.textContent).toContain("Your companies"));
    button(second, "Skip").click();
    await vi.waitFor(() => expect(second.textContent).toContain("Keyed key: skipped"));
    button(second, "Done").click();
    await vi.waitFor(() => expect(second.querySelector("section.setup")).toBeNull());
    expect(dropped.values.has(KEYS_STORAGE_KEY)).toBe(false);
  });

  /** Chooses only the source without CORS and continues. */
  async function chooseOnlyClosedSource(root: HTMLElement): Promise<void> {
    await vi.waitFor(() => expect(root.querySelector("section.setup")).not.toBeNull());
    root.querySelectorAll<HTMLInputElement>(".setup-sources input")[3]?.click();
    await vi.waitFor(() => expect(root.querySelectorAll<HTMLInputElement>(".setup-sources input")[3]?.checked).toBe(true));
    for (const index of [0, 2]) root.querySelectorAll<HTMLInputElement>(".setup-sources input")[index]?.click();
    await vi.waitFor(() => expect(root.querySelectorAll<HTMLInputElement>(".setup-sources input")[0]?.checked).toBe(false));
    button(root, "Continue").click();
  }

  it("asks for no key of a source a browser cannot call", async () => {
    const root = mount({ storage: memoryStorage() });
    await chooseOnlyClosedSource(root);

    await vi.waitFor(() => expect(root.textContent).toContain("Your companies"));
    expect(root.querySelector(".setup-key")).toBeNull();
    button(root, "Skip").click();
    await vi.waitFor(() => expect(root.textContent).not.toContain("Closed Source key"));
    expect(root.querySelector(".setup-summary")?.textContent).toContain("Sources: Closed Source");
  });

  it("asks for the key of that source where the transport can call it, and tests nothing it cannot send", async () => {
    const { transport, sent } = keyedTransport();
    const root = mount({ storage: memoryStorage(), testKey: keyTester(transport, "any"), reach: "any" });
    await chooseOnlyClosedSource(root);
    await vi.waitFor(() => expect(root.querySelector(".setup-key")?.textContent).toContain("Closed Source"));

    await enterKey(root, KEY);

    await vi.waitFor(() => expect(root.textContent).toContain("Your companies"));
    expect(sent.length).toBeGreaterThan(0);
  });

  it("shows no key anywhere on the page", async () => {
    const root = mount({ testKey: works });
    await toKeyStep(root);
    await enterKey(root, KEY);
    await vi.waitFor(() => expect(root.textContent).toContain("Your companies"));
    button(root, "Skip").click();
    await vi.waitFor(() => expect(root.textContent).toContain("Keyed key: saved"));

    expect(root.innerHTML).not.toContain(KEY);
  });
});

describe("keys stay in the browser's local storage", () => {
  /** Walks the first-start setup with a working key. */
  async function setUpWithKey(storage: KeyValueStore, extra: Parameters<typeof mount>[0] = {}): Promise<HTMLElement> {
    const root = mount({ storage, testKey: works, ...extra });
    await toKeyStep(root);
    await enterKey(root, KEY);
    await vi.waitFor(() => expect(root.textContent).toContain("Your companies"));
    button(root, "Skip").click();
    await vi.waitFor(() => expect(button(root, "Done")).toBeDefined());
    button(root, "Done").click();
    await vi.waitFor(() => expect(root.querySelector("section.setup")).toBeNull());
    return root;
  }

  it("keeps the key in one storage entry and in no other", async () => {
    const storage = memoryStorage();
    await setUpWithKey(storage);

    const holding = [...storage.values].filter(([, value]) => value.includes(KEY)).map(([name]) => name);
    expect(holding).toEqual([KEYS_STORAGE_KEY]);
  });

  it("puts no key into the exports of the companies and the settings", async () => {
    const storage = memoryStorage();
    const saveFile = vi.fn<(name: string, text: string) => void>();
    const root = await setUpWithKey(storage, { saveFile, starterCompanies: [{ system: "fakeboard", slug: "acme" }] });

    button(root, "Companies").click();
    await vi.waitFor(() => expect(root.querySelector("section.companies")).not.toBeNull());
    button(root, "Export").click();
    button(root, "Settings").click();
    await vi.waitFor(() => expect(root.querySelector("section.settings")).not.toBeNull());
    button(root, "Export settings").click();

    expect(saveFile.mock.calls.map(([name]) => name)).toEqual(["companies.json", "presets.json"]);
    for (const [, text] of saveFile.mock.calls) expect(text).not.toContain(KEY);
    // The settings page shows that a key is saved, never its value.
    expect(root.querySelector(".settings")?.textContent).toContain("saved");
    expect(root.innerHTML).not.toContain(KEY);
    expect(root.querySelector<HTMLInputElement>('.settings input[type="password"]')?.value).toBe("");
  });

  it("sends the key to its source in a header and writes it to no cache entry, status or message", async () => {
    const storage = memoryStorage();
    const { transport, sent } = keyedTransport();
    const writes: [string, string][] = [];
    const inner = indexedDbCacheStore("keys-test", new IDBFactory());
    const store: CacheStore = {
      get: (key) => inner.get(key),
      set: async (key, value) => {
        writes.push([key, value]);
        await inner.set(key, value);
      },
    };
    const views: RadarView[] = [];
    const load = async (_region: unknown, companies: readonly CompanyEntry[], run?: RunSettings) => {
      const view = await loadRadar({ plugins, companies, transport, cache: { store }, ...(run ? radarOptionsOf(plugins, run) : {}) });
      views.push(view);
      return view;
    };
    const root = await setUpWithKey(storage, { load });

    await vi.waitFor(() => expect(sent.some(({ headers }) => headers["X-Api-Key"] === KEY)).toBe(true));
    await vi.waitFor(() => expect(writes.length).toBeGreaterThan(0));
    expect(writes.flat().join("\n")).not.toContain(KEY);
    expect(JSON.stringify(views)).not.toContain(KEY);
    expect(root.innerHTML).not.toContain(KEY);
  });

  it("keeps a wrong key out of the status as well", async () => {
    const { transport } = keyedTransport("placeholder-bad");
    const run: RunSettings = { enabled: ["keyed"], sourceSettings: {}, freshnessMs: {}, keys: { [VAR]: KEY }, roles: [] };
    const store = memoryCacheStore();
    const view = await loadRadar({ plugins, companies: [], transport, cache: { store }, ...radarOptionsOf(plugins, run) });

    expect(view.sources.find(({ source }) => source === "keyed")?.state).toBe("error");
    expect(JSON.stringify(view)).not.toContain(KEY);
  });

  it("changes and removes a key in the settings", async () => {
    const storage = memoryStorage({ [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) });
    const root = mount({ storage });
    await vi.waitFor(() => expect(root.querySelector("h1")).not.toBeNull());
    button(root, "Settings").click();
    await vi.waitFor(() => expect(root.querySelector("section.settings")).not.toBeNull());

    const form = root.querySelector(".settings li form");
    type(form!.querySelector<HTMLInputElement>('input[type="password"]')!, KEY);
    await vi.waitFor(() => expect(form!.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe(KEY));
    submit(form);
    await vi.waitFor(() => expect(JSON.parse(storage.values.get(KEYS_STORAGE_KEY) ?? "{}")).toEqual({ [VAR]: KEY }));

    button(root, "Remove key").click();
    await vi.waitFor(() => expect(JSON.parse(storage.values.get(KEYS_STORAGE_KEY) ?? "{}")).toEqual({}));
  });
});

describe("settings", () => {
  async function openSettings(): Promise<HTMLElement> {
    const root = mount({ storage: memoryStorage({ [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) }) });
    await vi.waitFor(() => expect(root.querySelector("h1")).not.toBeNull());
    button(root, "Settings").click();
    await vi.waitFor(() => expect(root.querySelector("section.settings")).not.toBeNull());
    return root;
  }

  const settingsDone = () => memoryStorage({ [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) });
  const keyItem = (root: HTMLElement, label: string) => [...root.querySelectorAll(".settings li")].find((item) => item.textContent?.includes(label));

  it("has no key field for a source a browser cannot call, and says where the key works", async () => {
    const root = await openSettings();

    const closedItem = keyItem(root, "Closed Source key");
    expect(closedItem?.textContent).toContain("Only in the desktop app or CLI");
    expect(closedItem?.querySelector("input, form")).toBeNull();
    // A source the browser can call keeps its field.
    expect(keyItem(root, "Keyed key")?.querySelector('input[type="password"]')).not.toBeNull();
  });

  it("words the missing key field in German", async () => {
    const root = mount({ storage: settingsDone(), messages: de });
    await vi.waitFor(() => expect(root.querySelector("h1")).not.toBeNull());
    button(root, "Einstellungen").click();
    await vi.waitFor(() => expect(root.querySelector("section.settings")).not.toBeNull());

    const closedItem = keyItem(root, "Closed Source key");
    expect(closedItem?.textContent).toContain("Nur in der Desktop-App oder CLI");
    expect(closedItem?.querySelector("input")).toBeNull();
  });

  it("keeps the key field of that source where the transport can call it", async () => {
    const root = mount({ storage: settingsDone(), reach: "any" });
    await vi.waitFor(() => expect(root.querySelector("h1")).not.toBeNull());
    button(root, "Settings").click();
    await vi.waitFor(() => expect(root.querySelector("section.settings")).not.toBeNull());

    expect(keyItem(root, "Closed Source key")?.querySelector('input[type="password"]')).not.toBeNull();
    expect(root.querySelector(".settings")?.textContent).not.toContain("Only in the desktop app or CLI");
  });

  it("lets the user remove a key that is saved for such a source", async () => {
    const storage = memoryStorage({
      [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
      [KEYS_STORAGE_KEY]: JSON.stringify({ JOB_RADAR_CLOSED_API_KEY: KEY }),
    });
    const root = mount({ storage });
    await vi.waitFor(() => expect(root.querySelector("h1")).not.toBeNull());
    button(root, "Settings").click();
    await vi.waitFor(() => expect(root.querySelector("section.settings")).not.toBeNull());

    keyItem(root, "Closed Source key")?.querySelector("button")?.click();

    await vi.waitFor(() => expect(JSON.parse(storage.values.get(KEYS_STORAGE_KEY) ?? "{}")).toEqual({}));
  });

  it("switches a source on and reloads with it", async () => {
    const load = vi.fn<NonNullable<ComponentProps<typeof App>["load"]>>(empty);
    const storage = memoryStorage({ [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) });
    const root = mount({ storage, load });
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    button(root, "Settings").click();
    await vi.waitFor(() => expect(root.querySelector("section.settings")).not.toBeNull());

    root.querySelector<HTMLInputElement>('[data-source="shady"] input[type="checkbox"]')!.click();

    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(load.mock.calls[1]?.[2]?.enabled).toEqual(["fakeboard", "shady", "keyed"]);
    expect(JSON.parse(storage.values.get(SETTINGS_STORAGE_KEY) ?? "{}").sources).toEqual(["fakeboard", "shady", "keyed"]);
  });

  it("sets the freshness window, the maximum age and the page limit of a source", async () => {
    const load = vi.fn<NonNullable<ComponentProps<typeof App>["load"]>>(empty);
    const storage = memoryStorage({ [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) });
    const root = mount({ storage, load });
    button(root, "Settings").click();
    await vi.waitFor(() => expect(root.querySelector("section.settings")).not.toBeNull());
    const field = (label: string) => root.querySelector<HTMLInputElement>(`[aria-label="${label}: Fake Board"]`)!;

    for (const [label, value] of [["Freshness window (hours)", "12"], ["Maximum age (days)", "14"], ["Page limit", "2"]] as const) {
      field(label).value = value;
      field(label).dispatchEvent(new Event("change", { bubbles: true }));
    }

    await vi.waitFor(() => expect(JSON.parse(storage.values.get(SETTINGS_STORAGE_KEY) ?? "{}")).toMatchObject({ sourceSettings: { fakeboard: { maxAgeDays: 14, maxPages: 2 } }, freshnessHours: { fakeboard: 12 } }));
    await vi.waitFor(() => expect(load.mock.lastCall?.[2]).toMatchObject({ sourceSettings: { fakeboard: { maxAgeDays: 14, maxPages: 2 } }, freshnessMs: { fakeboard: 12 * 3_600_000 } }));
  });

  it("rejects a value that is not a whole number in range", async () => {
    const storage = memoryStorage({ [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) });
    const root = mount({ storage });
    button(root, "Settings").click();
    await vi.waitFor(() => expect(root.querySelector("section.settings")).not.toBeNull());
    const input = root.querySelector<HTMLInputElement>('[aria-label="Page limit: Fake Board"]')!;

    input.value = "0";
    input.dispatchEvent(new Event("change", { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toBe("Page limit must be a whole number of at least 1."));
    expect(input.value).toBe("");
    expect(storage.values.get(SETTINGS_STORAGE_KEY)).toBe(JSON.stringify({ setupDone: true }));
  });

  it("names the lower and the upper bound of a value", async () => {
    const storage = memoryStorage({ [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) });
    const root = mount({ storage });
    button(root, "Settings").click();
    await vi.waitFor(() => expect(root.querySelector("section.settings")).not.toBeNull());
    const input = root.querySelector<HTMLInputElement>('[aria-label="Freshness window (hours): Fake Board"]')!;

    input.value = "1000";
    input.dispatchEvent(new Event("change", { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toBe("Freshness window (hours) must be a whole number from 0 to 168."));
  });

  it("tells that keys could not be saved, and stops telling once a save works", async () => {
    let full = true;
    const base = memoryStorage({ [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) });
    const storage: KeyValueStore = {
      getItem: (key) => base.getItem(key),
      setItem: (key, value) => {
        if (full && key === KEYS_STORAGE_KEY) throw new Error("full");
        base.setItem(key, value);
      },
    };
    const root = mount({ storage });
    button(root, "Settings").click();
    await vi.waitFor(() => expect(root.querySelector("section.settings")).not.toBeNull());
    const save = async (value: string) => {
      const form = root.querySelector(".settings li form")!;
      type(form.querySelector<HTMLInputElement>('input[type="password"]')!, value);
      await vi.waitFor(() => expect(form.querySelector<HTMLInputElement>('input[type="password"]')?.value).toBe(value));
      submit(form);
    };

    await save(KEY);
    await vi.waitFor(() => expect(root.querySelector(".settings .problem")?.textContent).toBe("Your keys could not be saved and are lost when you reload the page: The keys cannot be saved: browser storage is not available or full"));
    expect(root.innerHTML).not.toContain(KEY);

    full = false;
    await save(OTHER_KEY);
    await vi.waitFor(() => expect(root.querySelector(".settings .problem")).toBeNull());
  });

  it("imports a settings file and reports what it ignored", async () => {
    const storage = memoryStorage({ [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) });
    const root = mount({ storage });
    button(root, "Settings").click();
    await vi.waitFor(() => expect(root.querySelector("section.settings")).not.toBeNull());
    const input = root.querySelector<HTMLInputElement>('.settings input[type="file"]')!;
    const content = JSON.stringify({ roles: [], sources: { fakeboard: { maxPages: 3 } } });
    Object.defineProperty(input, "files", { value: [new File([content], "presets.json")], configurable: true });

    input.dispatchEvent(new Event("change", { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector(".settings .notice")?.textContent).toBe("Settings of 1 source imported. Ignored, the web app has no equivalent: roles."));
    expect(JSON.parse(storage.values.get(SETTINGS_STORAGE_KEY) ?? "{}").sourceSettings).toEqual({ fakeboard: { maxPages: 3 } });
  });

  it("tells that a file cannot be imported and changes nothing", async () => {
    const root = await openSettings();
    const input = root.querySelector<HTMLInputElement>('.settings input[type="file"]')!;
    Object.defineProperty(input, "files", { value: [new File(["{oops"], "presets.json")], configurable: true });

    input.dispatchEvent(new Event("change", { bubbles: true }));

    await vi.waitFor(() => expect(root.querySelector(".settings .problem")?.textContent).toBe("The file could not be imported: The file is not valid JSON"));
  });
});

// @vitest-environment happy-dom
import type { FindResult } from "@job-radar/core";
import type { CompanyEntry } from "@job-radar/sources";
import { render } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { COMPANIES_STORAGE_KEY } from "../src/company-store.js";
import { en } from "../src/i18n/en.js";
import { radarView, type RadarView } from "../src/radar.js";
import { VIEW_STORAGE_KEY, type KeyValueStore } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const plugins = [fakeBoard("greenhouse", "Greenhouse"), fakeBoard("lever", "Lever")];
const KEY_VALUE = "invented-key-0000-1111";
const starter: CompanyEntry[] = [{ system: "lever", slug: "globex", name: "Globex" }];
const acmeFound: FindResult = {
  boards: [{ system: "greenhouse", label: "Greenhouse", slug: "acme-widgets", name: "Acme Widgets", jobs: 4 }],
  failures: [{ system: "lever", slug: "acme-widgets", code: "NETWORK", message: "offline" }],
};

let container: HTMLElement | undefined;

function storageWith(extra: Record<string, string> = {}): KeyValueStore & { values: Map<string, string> } {
  return memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }), ...extra });
}

function mount(options: { storage?: KeyValueStore; find?: ((query: string) => Promise<FindResult>) | null; saveFile?: (name: string, text: string) => void } = {}) {
  const load = vi.fn<(region: unknown, companies: readonly CompanyEntry[]) => Promise<RadarView>>(async () => radarView(plugins, { jobs: [], sources: [] }));
  container = document.createElement("div");
  document.body.append(container);
  render(
    <App
      load={load}
      messages={en}
      storage={options.storage ?? storageWith()}
      markStore={memoryMarkStore()}
      starterCompanies={starter}
      systems={new Map(plugins.map(({ id, label }) => [id, label]))}
      {...(options.find === null ? {} : { find: options.find ?? (async () => acmeFound) })}
      {...(options.saveFile ? { saveFile: options.saveFile } : {})}
    />,
    container,
  );
  return { root: container, load };
}

/** Clicks the enabled button with this label or text, once the render has put it on the page. */
async function press(root: HTMLElement, name: string): Promise<void> {
  await vi.waitFor(() => {
    const found = [...root.querySelectorAll("button")].find((candidate) => (candidate.getAttribute("aria-label") ?? candidate.querySelector(".label")?.textContent ?? candidate.textContent) === name);
    if (!found || found.disabled) throw new Error(`no enabled button "${name}"`);
    found.click();
  });
}

async function type(root: HTMLElement, text: string): Promise<void> {
  await vi.waitFor(() => {
    const input = root.querySelector<HTMLInputElement>('.settings-dialog .companies input[type="search"]');
    if (!input) throw new Error("no search field");
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
});

describe("company panel", () => {
  it("shows the starter list until the user changes it, and loads the radar with it", async () => {
    const { root, load } = mount();
    await press(root, "Companies");

    await vi.waitFor(() => expect(root.textContent).toContain("Globex"));
    expect(load.mock.calls[0]?.[1]).toEqual(starter);
  });

  it("adds a found company in one click, saves the list and reloads with it", async () => {
    const storage = storageWith();
    const { root, load } = mount({ storage });
    await press(root, "Companies");
    await type(root, "acme");
    await press(root, "Find");

    await vi.waitFor(() => expect(root.textContent).toContain("4 open jobs"));
    expect(root.textContent).toContain("1 board could not be checked");
    await press(root, "Add Acme Widgets (Greenhouse)");

    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(load.mock.calls[1]?.[1]).toEqual([...starter, { system: "greenhouse", slug: "acme-widgets", name: "Acme Widgets" }]);
    expect(JSON.parse(storage.values.get(COMPANIES_STORAGE_KEY) ?? "")).toHaveLength(2);
    await vi.waitFor(() => expect(root.textContent).toContain("On your list"));
  });

  it("says when nothing was found and when the search fails", async () => {
    const empty = mount({ find: async () => ({ boards: [], failures: [] }) });
    await press(empty.root, "Companies");
    await type(empty.root, "nobody");
    await press(empty.root, "Find");
    await vi.waitFor(() => expect(empty.root.textContent).toContain('No board with open jobs found for "nobody".'));
    render(null, empty.root);
    empty.root.remove();

    const failing = mount({ find: async () => Promise.reject(new Error("Name a company")) });
    await press(failing.root, "Companies");
    await type(failing.root, "x");
    await press(failing.root, "Find");
    await vi.waitFor(() => expect(failing.root.textContent).toContain("The search failed: Name a company"));
  });

  it("removes a company and keeps the removal after a reload", async () => {
    const storage = storageWith();
    const first = mount({ storage });
    await press(first.root, "Companies");
    await press(first.root, "Remove Globex (Lever)");
    await vi.waitFor(() => expect(first.root.textContent).toContain("No companies on your list yet."));
    render(null, first.root);
    first.root.remove();

    const second = mount({ storage });
    await press(second.root, "Companies");
    await vi.waitFor(() => expect(second.root.textContent).toContain("No companies on your list yet."));
  });

  it("exports the list without any key value, even when keys are set", async () => {
    const saveFile = vi.fn<(name: string, text: string) => void>();
    const storage = storageWith({ "job-radar.web.keys": JSON.stringify({ himalayas: KEY_VALUE }) });
    const { root } = mount({ storage, saveFile });
    await press(root, "Companies");
    await press(root, "Export");

    expect(saveFile).toHaveBeenCalledTimes(1);
    const [name, text] = saveFile.mock.calls[0] ?? [];
    expect(name).toBe("companies.json");
    expect(JSON.parse(text ?? "")).toEqual(starter);
    expect(text).not.toContain(KEY_VALUE);
  });

  it("imports a file, reports what it added and rejects a bad file without changing the list", async () => {
    const { root, load } = mount();
    await press(root, "Companies");
    await vi.waitFor(() => expect(root.querySelector('input[type="file"]')).not.toBeNull());
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    const choose = (content: string) => {
      const file = new File([content], "companies.json", { type: "application/json" });
      Object.defineProperty(input, "files", { value: [file], configurable: true });
      input?.dispatchEvent(new Event("change", { bubbles: true }));
    };

    choose(JSON.stringify([{ system: "lever", slug: "globex" }, { system: "greenhouse", slug: "acme-widgets" }]));
    await vi.waitFor(() => expect(root.textContent).toContain("1 company added, 1 already on the list."));
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));

    choose("not json");
    await vi.waitFor(() => expect(root.textContent).toContain("The file could not be imported: The file is not valid JSON"));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("does not reload or rewrite storage for an add or import that changes nothing, and clears an old notice", async () => {
    const storage = storageWith();
    const { root, load } = mount({ storage });
    await press(root, "Companies");
    await type(root, "acme");
    await press(root, "Find");
    await press(root, "Add Acme Widgets (Greenhouse)");
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    const choose = (content: string) => {
      Object.defineProperty(input, "files", { value: [new File([content], "companies.json")], configurable: true });
      input?.dispatchEvent(new Event("change", { bubbles: true }));
    };

    choose(JSON.stringify([{ system: "lever", slug: "globex" }]));
    await vi.waitFor(() => expect(root.textContent).toContain("0 companies added, 1 already on the list."));
    expect(load).toHaveBeenCalledTimes(2);

    await press(root, "Remove Globex (Lever)");
    await vi.waitFor(() => expect(root.textContent).not.toContain("0 companies added"));
  });

  it("says an import was not saved when the stored list cannot be read", async () => {
    const storage = storageWith({ [COMPANIES_STORAGE_KEY]: "not json" });
    const { root } = mount({ storage });
    await press(root, "Companies");
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    Object.defineProperty(input, "files", { value: [new File([JSON.stringify([{ system: "greenhouse", slug: "acme-widgets" }])], "c.json")], configurable: true });
    input?.dispatchEvent(new Event("change", { bubbles: true }));

    await vi.waitFor(() => expect(root.textContent).toContain("added for this visit only"));
    expect(storage.values.get(COMPANIES_STORAGE_KEY)).toBe("not json");
  });

  it("says when a chosen file cannot be read", async () => {
    const { root } = mount();
    await press(root, "Companies");
    const input = root.querySelector<HTMLInputElement>('input[type="file"]');
    const broken = { text: () => Promise.reject(new Error("denied")) };
    Object.defineProperty(input, "files", { value: [broken], configurable: true });
    input?.dispatchEvent(new Event("change", { bubbles: true }));

    await vi.waitFor(() => expect(root.textContent).toContain("The file could not be read."));
  });

  it("offers no search without a find function", async () => {
    const { root } = mount({ find: null });
    await press(root, "Companies");

    await vi.waitFor(() => expect(root.querySelector(".settings-dialog .companies")).not.toBeNull());
    expect(root.querySelector('.settings-dialog .companies input[type="search"]')).toBeNull();
  });

  it("leaves a stored list it cannot read untouched and does not save over it", async () => {
    const storage = storageWith({ [COMPANIES_STORAGE_KEY]: "not json" });
    const { root } = mount({ storage });
    await press(root, "Companies");
    await vi.waitFor(() => expect(root.textContent).toContain("could not be read and stays untouched"));

    await press(root, "Remove Globex (Lever)");

    expect(storage.values.get(COMPANIES_STORAGE_KEY)).toBe("not json");
  });
});

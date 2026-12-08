// @vitest-environment happy-dom
import { jobSummary, type RunResult } from "@job-radar/core";
import { render } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { COLOR_SCHEME_STORAGE_KEY } from "../src/color-scheme.js";
import { de } from "../src/i18n/de.js";
import { en } from "../src/i18n/en.js";
import { radarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const plugins = [fakeBoard("fakeboard", "Fake Board")];
const result: RunResult = {
  jobs: [jobSummary({ source: "fakeboard", nativeId: "a1", company: "Acme Widgets", title: "Backend Engineer", url: "https://fakeboard.invalid/a1" })],
  sources: [{ source: "fakeboard", label: "Fake Board", kind: "board", state: "ok", jobs: 1, requests: 1, pages: { cache: 0, unchanged: 0, loaded: 1, old: 0 }, bytes: 0, dropped: 0, errors: [] }],
};

/** The operating system's light or dark setting, which a test can switch while the app is open. */
function stubOperatingSystem(dark: boolean) {
  let current = dark;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  vi.stubGlobal("matchMedia", (query: string) => ({
    media: query,
    get matches() {
      return query === "(prefers-color-scheme: dark)" && current;
    },
    addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
  }));
  return (next: boolean) => {
    current = next;
    for (const listener of listeners) listener({ matches: next } as MediaQueryListEvent);
  };
}

let container: HTMLElement | undefined;

function mount(stored: Record<string, string> = {}, messages: typeof en = en) {
  container = document.createElement("div");
  document.body.append(container);
  const storage = memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }),
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }),
    ...stored,
  });
  render(<App load={async () => radarView(plugins, result)} messages={messages} storage={storage} markStore={memoryMarkStore()} plugins={plugins} />, container);
  return { root: container, storage };
}

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
  delete document.documentElement.dataset.scheme;
  vi.unstubAllGlobals();
});

const scheme = () => document.documentElement.dataset.scheme;

async function openSettings(root: HTMLElement, label = "Settings"): Promise<HTMLSelectElement> {
  const open = [...root.querySelectorAll("button")].find((item) => item.textContent?.trim() === label);
  open!.click();
  await vi.waitFor(() => expect(root.querySelector("section.settings")).not.toBeNull());
  return root.querySelector<HTMLSelectElement>(".settings .color-scheme select")!;
}

function choose(select: HTMLSelectElement, value: string): void {
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("the colour scheme", () => {
  it("is System by default and draws light while the operating system is light", async () => {
    stubOperatingSystem(false);
    const { root } = mount();

    expect(scheme()).toBe("light");
    const select = await openSettings(root);
    expect(select.value).toBe("system");
  });

  it("draws dark by default while the operating system is dark", () => {
    stubOperatingSystem(true);
    mount();

    expect(scheme()).toBe("dark");
  });

  it("offers Light, Dark, Paper and System in the settings", async () => {
    stubOperatingSystem(false);
    const { root } = mount();

    const select = await openSettings(root);
    expect([...select.options].map((option) => [option.value, option.textContent])).toEqual([
      ["light", "Light"],
      ["dark", "Dark"],
      ["paper", "Paper"],
      ["system", "Same as the system"],
    ]);
  });

  it("offers the choices in German", async () => {
    stubOperatingSystem(false);
    const { root } = mount({}, de);

    const select = await openSettings(root, "Einstellungen");
    expect(select.closest("label")?.textContent).toContain("Farbschema");
    expect([...select.options].map((option) => option.textContent)).toEqual(["Hell", "Dunkel", "Papier", "Wie das System"]);
  });

  it.each(["light", "dark", "paper"])("draws %s when the user chooses it, whatever the operating system asks, and keeps the choice", async (choice) => {
    stubOperatingSystem(choice === "light");
    const { root, storage } = mount();
    const select = await openSettings(root);

    choose(select, choice);

    await vi.waitFor(() => expect(scheme()).toBe(choice));
    expect(storage.values.get(COLOR_SCHEME_STORAGE_KEY)).toBe(choice);
  });

  it("survives a reload", async () => {
    stubOperatingSystem(false);
    const first = mount();
    choose(await openSettings(first.root), "paper");
    await vi.waitFor(() => expect(scheme()).toBe("paper"));
    render(null, first.root);
    delete document.documentElement.dataset.scheme;
    first.root.remove();

    const second = mount({ [COLOR_SCHEME_STORAGE_KEY]: first.storage.values.get(COLOR_SCHEME_STORAGE_KEY)! });

    expect(scheme()).toBe("paper");
    expect((await openSettings(second.root)).value).toBe("paper");
  });

  it("falls back to System for a stored value that is no choice", async () => {
    stubOperatingSystem(true);
    const { root } = mount({ [COLOR_SCHEME_STORAGE_KEY]: "neon" });

    expect(scheme()).toBe("dark");
    expect((await openSettings(root)).value).toBe("system");
  });

  it("follows the operating system live while System is chosen", () => {
    const switchSystem = stubOperatingSystem(false);
    mount();
    expect(scheme()).toBe("light");

    switchSystem(true);
    return vi.waitFor(() => expect(scheme()).toBe("dark")).then(async () => {
      switchSystem(false);
      await vi.waitFor(() => expect(scheme()).toBe("light"));
    });
  });

  it("ignores the operating system while a scheme is chosen", async () => {
    const switchSystem = stubOperatingSystem(false);
    const { root } = mount({ [COLOR_SCHEME_STORAGE_KEY]: "paper" });
    expect(scheme()).toBe("paper");

    switchSystem(true);
    await openSettings(root);

    expect(scheme()).toBe("paper");
  });

  it("returns to following the system when the user chooses System again", async () => {
    const switchSystem = stubOperatingSystem(false);
    const { root, storage } = mount({ [COLOR_SCHEME_STORAGE_KEY]: "paper" });
    const select = await openSettings(root);
    switchSystem(true);

    choose(select, "system");

    await vi.waitFor(() => expect(scheme()).toBe("dark"));
    expect(storage.values.get(COLOR_SCHEME_STORAGE_KEY)).toBe("system");
  });

  it("still works in a browser that cannot tell the operating system's setting", () => {
    vi.stubGlobal("matchMedia", undefined);
    mount();

    expect(scheme()).toBe("light");
  });
});

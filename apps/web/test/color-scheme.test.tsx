// @vitest-environment happy-dom
import { jobSummary, type RunResult } from "@job-radar/core";
import { render } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { COLOR_SCHEME_STORAGE_KEY } from "../src/color-scheme.js";
import { de } from "../src/i18n/de.js";
import { en, type Messages } from "../src/i18n/en.js";
import { radarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { openSettings } from "./support/settings-dialog.js";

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

/** Opens Appearance in the settings dialog and returns the control that chooses the colour scheme. */
async function openScheme(root: HTMLElement, messages: Messages = en): Promise<HTMLElement> {
  const dialog = await openSettings(root, "appearance", messages);
  return dialog.querySelector<HTMLElement>('[role="radiogroup"]')!;
}

const choices = (group: HTMLElement) => [...group.querySelectorAll<HTMLElement>('[role="radio"]')];
const labelOf = (name: string) => ({ paper: "Paper", dark: "Dark", system: "System" })[name]!;
const checked = (group: HTMLElement) => choices(group).find((radio) => radio.getAttribute("aria-checked") === "true")?.textContent;

function choose(group: HTMLElement, name: string): void {
  choices(group).find((radio) => radio.textContent === labelOf(name))!.click();
}

describe("the colour scheme", () => {
  it("is System by default and draws paper while the operating system is light", async () => {
    stubOperatingSystem(false);
    const { root } = mount();

    expect(scheme()).toBe("paper");
    expect(checked(await openScheme(root))).toBe("System");
  });

  it("draws dark by default while the operating system is dark", () => {
    stubOperatingSystem(true);
    mount();

    expect(scheme()).toBe("dark");
  });

  it("offers Paper, Dark and System in the settings", async () => {
    stubOperatingSystem(false);
    const { root } = mount();

    const group = await openScheme(root);
    expect(choices(group).map((radio) => radio.textContent)).toEqual(["Paper", "Dark", "System"]);
    expect(group.getAttribute("aria-labelledby")).not.toBeNull();
    expect(root.querySelector(`[id="${group.getAttribute("aria-labelledby")}"]`)?.textContent).toBe("Colour scheme");
    // Only the chosen one is in the tab order.
    expect(choices(group).map((radio) => radio.getAttribute("tabindex"))).toEqual(["-1", "-1", "0"]);
  });

  it("offers the choices in German", async () => {
    stubOperatingSystem(false);
    const { root } = mount({}, de);

    const group = await openScheme(root, de);
    expect(root.querySelector(`[id="${group.getAttribute("aria-labelledby")}"]`)?.textContent).toBe("Farbschema");
    expect(choices(group).map((radio) => radio.textContent)).toEqual(["Papier", "Dunkel", "System"]);
  });

  it.each(["paper", "dark"])("draws %s when the user chooses it, whatever the operating system asks, and keeps the choice", async (choice) => {
    stubOperatingSystem(choice === "paper");
    const { root, storage } = mount();
    const group = await openScheme(root);

    choose(group, choice);

    await vi.waitFor(() => expect(scheme()).toBe(choice));
    expect(storage.values.get(COLOR_SCHEME_STORAGE_KEY)).toBe(choice);
  });

  it("moves the choice with the arrow keys, as a radio group does", async () => {
    stubOperatingSystem(false);
    const { root, storage } = mount();
    const group = await openScheme(root);

    choices(group)[2]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));

    await vi.waitFor(() => expect(scheme()).toBe("dark"));
    expect(storage.values.get(COLOR_SCHEME_STORAGE_KEY)).toBe("dark");
    expect(choices(group).map((radio) => radio.getAttribute("tabindex"))).toEqual(["-1", "0", "-1"]);
  });

  it("survives a reload", async () => {
    stubOperatingSystem(false);
    const first = mount();
    choose(await openScheme(first.root), "paper");
    await vi.waitFor(() => expect(scheme()).toBe("paper"));
    render(null, first.root);
    delete document.documentElement.dataset.scheme;
    first.root.remove();

    const second = mount({ [COLOR_SCHEME_STORAGE_KEY]: first.storage.values.get(COLOR_SCHEME_STORAGE_KEY)! });

    expect(scheme()).toBe("paper");
    expect(checked(await openScheme(second.root))).toBe("Paper");
  });

  it("reads a stored choice of the removed Light scheme as Paper", async () => {
    stubOperatingSystem(true);
    const { root } = mount({ [COLOR_SCHEME_STORAGE_KEY]: "light" });

    expect(scheme()).toBe("paper");
    expect(checked(await openScheme(root))).toBe("Paper");
  });

  it("falls back to System for a stored value that is no choice", async () => {
    stubOperatingSystem(true);
    const { root } = mount({ [COLOR_SCHEME_STORAGE_KEY]: "neon" });

    expect(scheme()).toBe("dark");
    expect(checked(await openScheme(root))).toBe("System");
  });

  it("follows the operating system live while System is chosen", () => {
    const switchSystem = stubOperatingSystem(false);
    mount();
    expect(scheme()).toBe("paper");

    switchSystem(true);
    return vi.waitFor(() => expect(scheme()).toBe("dark")).then(async () => {
      switchSystem(false);
      await vi.waitFor(() => expect(scheme()).toBe("paper"));
    });
  });

  it("ignores the operating system while a scheme is chosen", async () => {
    const switchSystem = stubOperatingSystem(false);
    const { root } = mount({ [COLOR_SCHEME_STORAGE_KEY]: "paper" });
    expect(scheme()).toBe("paper");

    switchSystem(true);
    await openScheme(root);

    expect(scheme()).toBe("paper");
  });

  it("returns to following the system when the user chooses System again", async () => {
    const switchSystem = stubOperatingSystem(false);
    const { root, storage } = mount({ [COLOR_SCHEME_STORAGE_KEY]: "paper" });
    const group = await openScheme(root);
    switchSystem(true);

    choose(group, "system");

    await vi.waitFor(() => expect(scheme()).toBe("dark"));
    expect(storage.values.get(COLOR_SCHEME_STORAGE_KEY)).toBe("system");
  });

  it("still works in a browser that cannot tell the operating system's setting", () => {
    vi.stubGlobal("matchMedia", undefined);
    mount();

    expect(scheme()).toBe("paper");
  });
});

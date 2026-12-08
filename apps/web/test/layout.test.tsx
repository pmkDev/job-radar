// @vitest-environment happy-dom
import { jobSummary, type RunResult, type SourceStatus } from "@job-radar/core";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en } from "../src/i18n/en.js";
import { radarView, type RadarView } from "../src/radar.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY, type KeyValueStore } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const plugins = [
  fakeBoard("fakeboard", "Fake Board"),
  fakeBoard("brokenboard", "Broken Board"),
  fakeBoard("partialboard", "Partial Board"),
  fakeBoard("emptyboard", "Empty Board"),
  fakeBoard("closedboard", "Closed Board", { cors: false }),
];

function status(fields: Partial<SourceStatus> & Pick<SourceStatus, "source" | "label" | "state">): SourceStatus {
  return { kind: "board", jobs: 0, requests: 0, pages: { cache: 0, unchanged: 0, loaded: 0, old: 0 }, bytes: 0, dropped: 0, errors: [], ...fields };
}

/** Three invented jobs from the one source that worked; the other sources show every state a source can be in. */
const result: RunResult = {
  jobs: [
    jobSummary({ source: "fakeboard", nativeId: "a1", company: "Acme Widgets", title: "Backend Engineer", url: "https://fakeboard.invalid/a1", locations: ["Berlin"], workModel: "Hybrid", postedAt: "2026-11-30" }),
    jobSummary({ source: "fakeboard", nativeId: "b1", company: "Globex", title: "Data Analyst", url: "https://fakeboard.invalid/b1", locations: ["Vienna"], workModel: "OnSite", postedAt: "2026-12-03" }),
    jobSummary({ source: "fakeboard", nativeId: "c1", company: "Initech", title: "Product Designer", url: "https://fakeboard.invalid/c1", locations: ["Zurich"], workModel: "Remote", postedAt: "2026-11-25" }),
  ],
  sources: [
    status({ source: "fakeboard", label: "Fake Board", state: "ok", jobs: 3, pages: { cache: 0, unchanged: 0, loaded: 1, old: 0 } }),
    status({ source: "brokenboard", label: "Broken Board", state: "error", errors: [{ target: "initech", code: "NETWORK", message: "Broken Board answered with HTTP 500" }] }),
    status({ source: "partialboard", label: "Partial Board", state: "partial", jobs: 1, errors: [{ target: "globex", code: "NETWORK", message: "timed out" }] }),
    status({ source: "emptyboard", label: "Empty Board", state: "skipped", note: "No companies or search terms configured" }),
  ],
};

const NOW = Date.UTC(2026, 11, 6, 12);

let container: HTMLElement | undefined;
let clock = NOW;

function anywhere(): KeyValueStore {
  return memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }), [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true }) });
}

function mount(load: () => Promise<RadarView>, options: { messages?: typeof en; withSettings?: boolean; storage?: KeyValueStore } = {}): HTMLElement {
  container = document.createElement("div");
  document.body.append(container);
  render(
    <App
      load={load}
      messages={options.messages ?? en}
      storage={options.storage ?? anywhere()}
      markStore={memoryMarkStore()}
      now={() => clock}
      {...(options.withSettings === false ? {} : { plugins })}
    />,
    container,
  );
  return container;
}

async function ready(options?: { messages?: typeof en; withSettings?: boolean; storage?: KeyValueStore }): Promise<HTMLElement> {
  const root = mount(async () => radarView(plugins, result), options);
  await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(3));
  return root;
}

beforeEach(() => {
  clock = NOW;
});

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
  vi.useRealTimers();
});

function titles(root: HTMLElement): string[] {
  return [...root.querySelectorAll("tbody tr")].map((row) => row.querySelector(".title .name")?.textContent ?? "");
}

/** The button whose accessible label, else its label text, starts with `name`. */
function named(root: ParentNode, name: string): HTMLButtonElement {
  const found = [...root.querySelectorAll("button")].find((item) => (item.getAttribute("aria-label") ?? item.querySelector(".label")?.textContent ?? item.textContent ?? "").trim().startsWith(name));
  if (!found) throw new Error(`No button ${name}`);
  return found;
}

function listButton(root: HTMLElement, name: string): HTMLButtonElement {
  const found = [...root.querySelectorAll<HTMLButtonElement>(".sidebar nav button")].find((item) => item.querySelector(".label")?.textContent === name);
  if (!found) throw new Error(`No list ${name}`);
  return found;
}

function search(root: HTMLElement, text: string): void {
  const field = root.querySelector<HTMLInputElement>('.top-bar input[type="search"]');
  if (!field) throw new Error("No search field");
  field.value = text;
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("the layout", () => {
  it("has a sidebar, a slim top bar and the table, and none of the old header and inline panels", async () => {
    const root = await ready();

    expect(root.querySelector("aside.sidebar")).not.toBeNull();
    expect(root.querySelector("header.top-bar")).not.toBeNull();
    expect(root.querySelector("header.top")).toBeNull();
    // Refresh is a small icon, not a button with a word; Companies and Settings live in the sidebar.
    expect(root.querySelector("main button.refresh")?.textContent).toBe("");
    expect(root.querySelector("main")?.textContent).not.toContain("Companies");
    expect(root.querySelector(".sidebar .bottom")?.textContent).toContain("Companies");
    expect(root.querySelector(".sidebar .bottom")?.textContent).toContain("Settings");
  });

  it("leaves out the settings button where there are no sources to set up", async () => {
    const root = await ready({ withSettings: false });

    expect(root.querySelector(".sidebar .bottom")?.textContent).toContain("Companies");
    expect(root.querySelector(".sidebar .bottom")?.textContent).not.toContain("Settings");
  });
});

describe("the sidebar lists", () => {
  it("show how many postings each list holds, count marks, and switch the list", async () => {
    const root = await ready();
    const counts = () => ["Open", "Interesting", "Applied", "Hidden", "All"].map((name) => `${name} ${listButton(root, name).querySelector(".count")?.textContent}`);
    expect(counts()).toEqual(["Open 3", "Interesting 0", "Applied 0", "Hidden 0", "All 3"]);

    named(root.querySelector("tbody") as HTMLElement, "Mark interesting: Data Analyst at Globex").click();
    await vi.waitFor(() => expect(counts()).toEqual(["Open 3", "Interesting 1", "Applied 0", "Hidden 0", "All 3"]));
    named(root.querySelector("tbody") as HTMLElement, "Mark hidden: Product Designer at Initech").click();
    await vi.waitFor(() => expect(counts()).toEqual(["Open 2", "Interesting 1", "Applied 0", "Hidden 1", "All 3"]));

    listButton(root, "Hidden").click();
    await vi.waitFor(() => expect(titles(root)).toEqual(["Product Designer"]));
  });

  it("highlight the selected list and name it in the top bar", async () => {
    const root = await ready();
    expect(listButton(root, "Open").getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector(".top-bar h1")?.textContent).toBe("Open");

    listButton(root, "All").click();

    await vi.waitFor(() => expect(root.querySelector(".top-bar h1")?.textContent).toBe("All"));
    expect(listButton(root, "All").getAttribute("aria-pressed")).toBe("true");
    expect(listButton(root, "Open").getAttribute("aria-pressed")).toBe("false");
  });
});

describe("the sidebar sources", () => {
  function line(root: HTMLElement, source: string): HTMLElement {
    const found = root.querySelector<HTMLElement>(`.sidebar [data-source="${source}"]`);
    if (!found) throw new Error(`No source ${source}`);
    return found;
  }

  it("lists every source with a state dot, its job count and its state in words", async () => {
    const root = await ready();

    expect(line(root, "fakeboard").getAttribute("data-state")).toBe("ok");
    expect(line(root, "fakeboard").querySelector(".count")?.textContent).toBe("3");
    expect(line(root, "fakeboard").getAttribute("title")).toBe("Fake Board: ok · 3 jobs · 1 loaded");
    expect(line(root, "partialboard").getAttribute("data-state")).toBe("partial");
    expect(line(root, "partialboard").querySelector(".count")?.textContent).toBe("1");
    expect(line(root, "partialboard").getAttribute("title")).toBe("Partial Board: partly failed · 1 job · globex: timed out");
    expect(line(root, "brokenboard").getAttribute("data-state")).toBe("error");
    expect(line(root, "brokenboard").getAttribute("title")).toBe("Broken Board: failed · initech: Broken Board answered with HTTP 500");
    // A source that did not run has no count and shows its state.
    expect(line(root, "emptyboard").getAttribute("data-state")).toBe("skipped");
    expect(line(root, "emptyboard").querySelector(".count")?.textContent).toBe("");
    expect(line(root, "closedboard").getAttribute("data-state")).toBe("unavailable");
    expect(line(root, "closedboard").getAttribute("title")).toBe("Closed Board: not available in the browser");
    expect(root.querySelectorAll(".sidebar .sources > li")).toHaveLength(plugins.length);
    // Every dot is decoration: the state is also text, so that it does not rest on colour alone.
    expect(line(root, "brokenboard").querySelector(".dot")?.getAttribute("aria-hidden")).toBe("true");
    expect(line(root, "brokenboard").querySelector(".sr-only")?.textContent).toContain("failed");
  });
});

describe("the top bar", () => {
  it("narrows the list as one types in the search field, and names it for screen readers", async () => {
    const root = await ready();
    expect(root.querySelector('.top-bar input[type="search"]')?.getAttribute("aria-label")).toBe("Search jobs");

    search(root, "analyst");

    await vi.waitFor(() => expect(titles(root)).toEqual(["Data Analyst"]));
    expect(root.querySelector("[role=status]")?.textContent).toBe("1 of 3 jobs");
  });

  it("opens and closes the filter card from the filter icon", async () => {
    const root = await ready();
    const icon = () => root.querySelector<HTMLButtonElement>("button.filter-toggle") as HTMLButtonElement;
    expect(root.querySelector(".filter-card")).toBeNull();
    expect(icon().getAttribute("aria-expanded")).toBe("false");

    act(() => icon().click());
    expect(icon().getAttribute("aria-expanded")).toBe("true");
    const card = root.querySelector(".filter-card");
    expect(card).not.toBeNull();
    expect(icon().getAttribute("aria-controls")).toBe(card?.id);
    // The company search comes first, then the role chips, the detailed filters below.
    expect(card?.firstElementChild?.textContent).toContain("Company");
    expect(card?.children[1]?.getAttribute("aria-label")).toBe("Role");
    const labels = [...(card?.querySelectorAll(".controls label") ?? [])].map((label) => label.textContent?.trim());
    for (const name of ["Region", "Work model", "Department", "Employment type", "Posted", "Source", "Only with salary"]) {
      expect(labels.some((label) => label?.startsWith(name))).toBe(true);
    }
    expect(card?.textContent).toContain("Reset filters");

    act(() => icon().click());
    expect(root.querySelector(".filter-card")).toBeNull();
  });

  it("closes the filter card with Esc and returns to the icon", async () => {
    const root = await ready();
    const icon = root.querySelector<HTMLButtonElement>("button.filter-toggle") as HTMLButtonElement;
    act(() => icon.click());

    act(() => {
      root.querySelector(".filter-card select")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    expect(root.querySelector(".filter-card")).toBeNull();
    expect(document.activeElement).toBe(icon);
  });

  it("counts the active filters in a badge on the filter icon", async () => {
    const root = await ready();
    const icon = () => root.querySelector<HTMLButtonElement>("button.filter-toggle") as HTMLButtonElement;
    expect(icon().querySelector(".badge")).toBeNull();
    expect(icon().getAttribute("aria-label")).toBe("Filters");

    search(root, "analyst");
    await vi.waitFor(() => expect(icon().querySelector(".badge")?.textContent).toBe("1"));
    act(() => icon().click());
    const role = [...root.querySelectorAll<HTMLButtonElement>(".filter-card .chips button")].find((chip) => chip.textContent === "Backend");
    act(() => role?.click());

    await vi.waitFor(() => expect(icon().querySelector(".badge")?.textContent).toBe("2"));
    expect(icon().getAttribute("aria-label")).toBe("Filters, 2 active");
  });

  it("shows the active filters as removable chips while the card is closed", async () => {
    const root = await ready();
    search(root, "analyst");
    await vi.waitFor(() => expect(root.querySelectorAll(".active-filters button")).toHaveLength(1));
    const chips = () => [...root.querySelectorAll(".active-filters button")].map((chip) => chip.getAttribute("aria-label"));
    expect(chips()).toEqual(["Remove filter: Title or team contains: analyst"]);
    act(() => root.querySelector<HTMLButtonElement>("button.filter-toggle")?.click());
    expect(root.querySelector(".active-filters")).toBeNull();
    act(() => root.querySelector<HTMLButtonElement>("button.filter-toggle")?.click());

    act(() => root.querySelector<HTMLButtonElement>(".active-filters button")?.click());

    await vi.waitFor(() => expect(titles(root)).toHaveLength(3));
    expect(root.querySelector(".active-filters")).toBeNull();
    expect(root.querySelector<HTMLInputElement>('.top-bar input[type="search"]')?.value).toBe("");
  });

  it("shows a chosen role as a chip that removes the role", async () => {
    const root = await ready();
    act(() => root.querySelector<HTMLButtonElement>("button.filter-toggle")?.click());
    const backend = [...root.querySelectorAll<HTMLButtonElement>(".filter-card .chips button")].find((chip) => chip.textContent === "Backend");
    act(() => backend?.click());
    await vi.waitFor(() => expect(titles(root)).toEqual(["Backend Engineer"]));
    act(() => root.querySelector<HTMLButtonElement>("button.filter-toggle")?.click());
    expect(root.querySelector(".active-filters button")?.getAttribute("aria-label")).toBe("Remove filter: Role: Backend");

    act(() => root.querySelector<HTMLButtonElement>(".active-filters button")?.click());

    await vi.waitFor(() => expect(titles(root)).toHaveLength(3));
  });
});

describe("the data age and the refresh icon", () => {
  it("shows how old the loaded data is and keeps it current while the page is open", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const root = await ready();
    expect(root.querySelector(".top-bar .age")?.textContent).toBe("updated just now");

    clock += 12 * 60_000;
    act(() => {
      vi.advanceTimersByTime(30_000);
    });

    expect(root.querySelector(".top-bar .age")?.textContent).toBe("updated 12 minutes ago");
  });

  it("counts the age of the oldest cached page into the age of the data", async () => {
    const aged: RunResult = { ...result, sources: [status({ source: "fakeboard", label: "Fake Board", state: "ok", jobs: 3, cacheAgeMs: 2 * 3_600_000 })] };
    const root = mount(async () => radarView(plugins, aged));
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(3));

    expect(root.querySelector(".top-bar .age")?.textContent).toBe("updated 2 hours ago");
  });

  it("reloads from the refresh icon, which spins and is disabled while loading", async () => {
    let finish: (view: RadarView) => void = () => {};
    const load = vi
      .fn<() => Promise<RadarView>>()
      .mockResolvedValueOnce(radarView(plugins, result))
      .mockImplementationOnce(() => new Promise<RadarView>((resolve) => (finish = resolve)));
    const root = mount(load);
    await vi.waitFor(() => expect(root.querySelectorAll("tbody tr")).toHaveLength(3));
    const refresh = () => root.querySelector<HTMLButtonElement>("button.refresh") as HTMLButtonElement;
    expect(refresh().getAttribute("aria-label")).toBe("Refresh");
    expect(refresh().querySelector(".spin")).toBeNull();

    refresh().click();

    await vi.waitFor(() => expect(refresh().querySelector(".spin")).not.toBeNull());
    expect(refresh().disabled).toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
    clock += 5 * 60_000;
    finish(radarView(plugins, result));
    await vi.waitFor(() => expect(refresh().querySelector(".spin")).toBeNull());
    expect(refresh().disabled).toBe(false);
    expect(root.querySelector(".top-bar .age")?.textContent).toBe("updated just now");
  });
});

describe("the mark buttons", () => {
  it("are icon buttons that keep their names as accessible labels and say whether they are set", async () => {
    const root = await ready();
    const row = [...root.querySelectorAll("tbody tr")].find((candidate) => candidate.querySelector(".name")?.textContent === "Data Analyst") as HTMLElement;
    const marks = [...row.querySelectorAll<HTMLButtonElement>("button.mark")];

    expect(marks.map((mark) => mark.getAttribute("aria-label"))).toEqual([
      "Mark interesting: Data Analyst at Globex",
      "Mark applied: Data Analyst at Globex",
      "Mark hidden: Data Analyst at Globex",
    ]);
    // Only an icon on screen; the name is the label (and the tooltip).
    expect(marks.map((mark) => mark.textContent)).toEqual(["", "", ""]);
    expect(marks.every((mark) => mark.querySelector("svg[aria-hidden=true]") !== null)).toBe(true);
    expect(marks.map((mark) => mark.getAttribute("title"))).toEqual(["Mark interesting", "Mark applied", "Mark hidden"]);

    marks[1]?.click();

    await vi.waitFor(() => expect(listButton(root, "Applied").querySelector(".count")?.textContent).toBe("1"));
  });
});

describe("the settings dialog", () => {
  it("opens from the sidebar over the table, not above it, and closes with Esc", async () => {
    const root = await ready();
    expect(root.querySelector(".settings-dialog")).toBeNull();

    named(root.querySelector(".sidebar") as HTMLElement, "Companies").click();

    await vi.waitFor(() => expect(root.querySelector(".settings-dialog .companies")).not.toBeNull());
    expect(root.querySelector("main .companies")).toBeNull();
    expect(titles(root)).toHaveLength(3);

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(root.querySelector(".settings-dialog")).toBeNull();
  });

  it("opens on Companies from Companies and on Appearance from Settings, and closes with its button", async () => {
    const root = await ready();
    const sidebar = root.querySelector(".sidebar") as HTMLElement;
    named(sidebar, "Companies").click();
    await vi.waitFor(() => expect(root.querySelector(".settings-dialog [data-section=companies]")).not.toBeNull());
    expect(named(sidebar, "Companies").getAttribute("aria-pressed")).toBe("true");
    named(root.querySelector(".settings-dialog") as HTMLElement, "Close settings").click();
    await vi.waitFor(() => expect(root.querySelector(".settings-dialog")).toBeNull());

    named(sidebar, "Settings").click();

    await vi.waitFor(() => expect(root.querySelector(".settings-dialog [data-section=appearance]")).not.toBeNull());
    expect(root.querySelectorAll(".settings-dialog")).toHaveLength(1);
    expect(named(sidebar, "Settings").getAttribute("aria-pressed")).toBe("true");
    expect(named(sidebar, "Companies").getAttribute("aria-pressed")).toBe("false");
  });
});

describe("the sidebar as a drawer on narrow screens", () => {
  const menu = (root: HTMLElement) => named(root.querySelector(".top-bar") as HTMLElement, "Menu");
  const expanded = (root: HTMLElement) => menu(root).getAttribute("aria-expanded");
  const backdrop = (root: HTMLElement) => root.querySelector<HTMLElement>(".drawer-backdrop");
  const pressEscape = () => act(() => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));

  it("has a menu button in the top bar that is named, reports that the sidebar is closed and points to the sidebar", async () => {
    const root = await ready();

    expect(menu(root).getAttribute("aria-label")).toBe("Menu");
    expect(expanded(root)).toBe("false");
    expect(menu(root).getAttribute("aria-controls")).toBe(root.querySelector("aside.sidebar")?.id);
    expect(backdrop(root)).toBeNull();
  });

  it("opens with the menu button, which then reports that it is expanded, and closes with it again", async () => {
    const root = await ready();

    act(() => menu(root).click());
    expect(expanded(root)).toBe("true");
    expect(backdrop(root)).not.toBeNull();
    expect(document.activeElement).toBe(root.querySelector("aside.sidebar"));

    act(() => menu(root).click());
    expect(expanded(root)).toBe("false");
    expect(backdrop(root)).toBeNull();
  });

  it("closes when a list is selected, and the list changes", async () => {
    const root = await ready();
    act(() => menu(root).click());

    act(() => listButton(root, "All").click());

    expect(expanded(root)).toBe("false");
    expect(root.querySelector(".top-bar h1")?.textContent).toBe("All");
  });

  it("closes when a source is selected, and the source is selected", async () => {
    const root = await ready();
    act(() => menu(root).click());
    const source = root.querySelector<HTMLButtonElement>('.sidebar [data-source="fakeboard"] button');

    act(() => source?.click());

    expect(expanded(root)).toBe("false");
    expect(source?.getAttribute("aria-pressed")).toBe("true");
  });

  it("closes on a click on the backdrop", async () => {
    const root = await ready();
    act(() => menu(root).click());

    act(() => backdrop(root)?.click());

    expect(expanded(root)).toBe("false");
    expect(backdrop(root)).toBeNull();
  });

  it("closes on Esc, and returns the focus to the menu button", async () => {
    const root = await ready();
    act(() => menu(root).focus());
    act(() => menu(root).click());

    pressEscape();

    expect(expanded(root)).toBe("false");
    expect(document.activeElement).toBe(menu(root));
  });

  it("closes when Companies or Settings is chosen, which open the settings dialog", async () => {
    const root = await ready();
    act(() => menu(root).click());

    act(() => named(root.querySelector(".sidebar") as HTMLElement, "Companies").click());

    expect(expanded(root)).toBe("false");
    expect(root.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it("has the menu button on a posting's detail page too, and Esc closes only the drawer there, not the page", async () => {
    const root = await ready();
    act(() => root.querySelector<HTMLElement>("tbody tr")?.click());
    await vi.waitFor(() => expect(root.querySelector(".detail")).not.toBeNull());
    const detailMenu = named(root.querySelector(".detail-bar") as HTMLElement, "Menu");

    act(() => detailMenu.click());
    expect(detailMenu.getAttribute("aria-expanded")).toBe("true");
    pressEscape();

    expect(detailMenu.getAttribute("aria-expanded")).toBe("false");
    expect(root.querySelector(".detail")).not.toBeNull();
    pressEscape();
    await vi.waitFor(() => expect(root.querySelector(".detail")).toBeNull());
  });

  it("is modal: the page behind is inert, Tab stays inside, and the focus returns to the menu button on close", async () => {
    const root = await ready();
    act(() => menu(root).focus());
    act(() => menu(root).click());
    const sidebar = root.querySelector("aside.sidebar") as HTMLElement;
    const buttons = [...sidebar.querySelectorAll<HTMLButtonElement>("button")];
    const first = buttons[0] as HTMLButtonElement;
    const last = buttons[buttons.length - 1] as HTMLButtonElement;

    expect(root.querySelector("main")?.hasAttribute("inert")).toBe(true);
    expect(sidebar.hasAttribute("inert")).toBe(false);
    expect(backdrop(root)?.hasAttribute("inert")).toBe(false);
    act(() => last.focus());
    const forward = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    act(() => void last.dispatchEvent(forward));
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
    const backward = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
    act(() => void first.dispatchEvent(backward));
    expect(backward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
    const inside = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    act(() => buttons[1]?.focus());
    act(() => void buttons[1]?.dispatchEvent(inside));
    expect(inside.defaultPrevented).toBe(false);

    pressEscape();

    expect(root.querySelector("main")?.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(menu(root));
  });

  it("puts the focus on the new menu button when a selection removes the detail page that had the one that opened it", async () => {
    const root = await ready();
    act(() => root.querySelector<HTMLElement>("tbody tr")?.click());
    await vi.waitFor(() => expect(root.querySelector(".detail")).not.toBeNull());
    const detailMenu = named(root.querySelector(".detail-bar") as HTMLElement, "Menu");
    act(() => detailMenu.focus());
    act(() => detailMenu.click());

    act(() => listButton(root, "All").click());

    await vi.waitFor(() => expect(root.querySelector(".detail")).toBeNull());
    expect(detailMenu.isConnected).toBe(false);
    expect(document.activeElement).toBe(menu(root));
  });

  describe("when the width changes", () => {
    /**
     * A stand-in for matchMedia for a screen with a width, a height and a touch screen or a mouse. It answers lists of
     * conditions joined by "and" and separated by commas with "(max-width: Npx)", "(min-width: Npx)", "(max-height: Npx)" and
     * "(pointer: coarse)", also with a leading "not" for the whole list.
     */
    function fakeScreen(initial: number, options: { height?: number; touch?: boolean } = {}) {
      let width = initial;
      let height = options.height ?? 800;
      const touch = options.touch ?? false;
      const watchers: Array<{ query: string; listener: (event: { matches: boolean }) => void }> = [];
      const holds = (condition: string): boolean => {
        const found = /\((max|min)-(width|height):\s*([\d.]+)px\)/.exec(condition);
        if (found) {
          const size = found[2] === "width" ? width : height;
          return found[1] === "max" ? size <= Number(found[3]) : size >= Number(found[3]);
        }
        return /\(pointer:\s*coarse\)/.test(condition) && touch; // another kind of query, such as the colour scheme, does not hold
      };
      const matches = (query: string): boolean => {
        const negated = /^not\b/.test(query.trim());
        const listed = query.replace(/^\s*not\b/, "").split(",").some((alternative) => alternative.split(/\band\b/).every(holds));
        return listed !== negated;
      };
      vi.stubGlobal("matchMedia", (query: string) => ({
        get matches() {
          return matches(query);
        },
        addEventListener: (_type: string, listener: (event: { matches: boolean }) => void) => watchers.push({ query, listener }),
        removeEventListener: (_type: string, listener: unknown) => {
          const at = watchers.findIndex((watcher) => watcher.listener === listener);
          if (at >= 0) watchers.splice(at, 1);
        },
      }));
      return {
        resize: (nextWidth: number, nextHeight = height) => {
          width = nextWidth;
          height = nextHeight;
          act(() => watchers.slice().forEach((watcher) => watcher.listener({ matches: matches(watcher.query) })));
        },
      };
    }

    afterEach(() => void vi.unstubAllGlobals());

    describe("the sort control", () => {
      const sortSelect = (root: HTMLElement) => root.querySelector<HTMLSelectElement>(".sort-compact select");
      const choose = (select: HTMLSelectElement, value: string) => {
        select.value = value;
        act(() => void select.dispatchEvent(new Event("change", { bubbles: true })));
      };

      it("replaces the header sort buttons with a select and a direction button on narrow screens", async () => {
        fakeScreen(360);
        const root = await ready();

        expect(root.querySelector("thead")).toBeNull();
        expect(sortSelect(root)?.value).toBe("posted");
        expect([...(sortSelect(root)?.options ?? [])].map((option) => option.value)).toEqual(["company", "title", "locations", "workModel", "compensation", "posted", "source"]);
        expect(named(root, "Descending").getAttribute("aria-label")).toBe("Descending, switch to ascending");
        expect(titles(root)).toEqual(["Data Analyst", "Backend Engineer", "Product Designer"]);
      });

      it("keeps the table header and no select on wide screens", async () => {
        fakeScreen(1200);
        const root = await ready();

        expect(sortSelect(root)).toBeNull();
        expect(root.querySelector("thead th[aria-sort]")?.getAttribute("aria-sort")).toBe("descending");
      });

      it("sorts by the chosen column, and the direction button reverses the order", async () => {
        fakeScreen(360);
        const root = await ready();

        choose(sortSelect(root) as HTMLSelectElement, "company");
        await vi.waitFor(() => expect(titles(root)).toEqual(["Backend Engineer", "Data Analyst", "Product Designer"]));
        expect(named(root, "Ascending").getAttribute("aria-label")).toBe("Ascending, switch to descending");

        act(() => named(root, "Ascending").click());
        await vi.waitFor(() => expect(titles(root)).toEqual(["Product Designer", "Data Analyst", "Backend Engineer"]));
        expect(named(root, "Descending").getAttribute("aria-label")).toBe("Descending, switch to ascending");
      });

      it("stores the same view setting as a click on the header and shows it on a wide screen", async () => {
        const narrowStorage = anywhere();
        fakeScreen(360);
        const narrowRoot = await ready({ storage: narrowStorage });
        choose(sortSelect(narrowRoot) as HTMLSelectElement, "title");
        await vi.waitFor(() => expect(titles(narrowRoot)).toEqual(["Backend Engineer", "Data Analyst", "Product Designer"]));
        render(null, container as HTMLElement);
        container?.remove();

        fakeScreen(1200);
        const wideStorage = anywhere();
        const wideRoot = await ready({ storage: wideStorage });
        act(() => named(wideRoot, "Title").click());
        await vi.waitFor(() => expect(wideRoot.querySelector("th[aria-sort]")?.getAttribute("aria-sort")).toBe("ascending"));

        expect(narrowStorage.getItem(VIEW_STORAGE_KEY)).toBe(wideStorage.getItem(VIEW_STORAGE_KEY));
      });

      it("has German texts", async () => {
        fakeScreen(360);
        const root = await ready({ messages: de });

        expect(root.querySelector(".sort-compact label")?.textContent).toContain("Sortieren nach");
        expect(named(root, "Absteigend").getAttribute("aria-label")).toBe("Absteigend, auf aufsteigend umschalten");
      });
    });

    it("closes an open drawer at a fractional width between the narrow and the wide layout, and gives Esc back to the detail page", async () => {
      const screen = fakeScreen(700);
      const root = await ready();
      act(() => root.querySelector<HTMLElement>("tbody tr")?.click());
      await vi.waitFor(() => expect(root.querySelector(".detail")).not.toBeNull());
      const detailMenu = named(root.querySelector(".detail-bar") as HTMLElement, "Menu");
      act(() => detailMenu.click());
      expect(detailMenu.getAttribute("aria-expanded")).toBe("true");

      screen.resize(800.5);

      expect(detailMenu.getAttribute("aria-expanded")).toBe("false");
      expect(root.querySelector("main")?.hasAttribute("inert")).toBe(false);
      pressEscape();
      await vi.waitFor(() => expect(root.querySelector(".detail")).toBeNull());
    });

    it("stays open while the width stays narrow", async () => {
      const screen = fakeScreen(700);
      const root = await ready();
      act(() => menu(root).click());

      screen.resize(799.5);

      expect(expanded(root)).toBe("true");
    });

    it("stays open on a phone held sideways, which is wider than the narrow width but has a touch screen and little height", async () => {
      const screen = fakeScreen(700, { height: 390, touch: true });
      const root = await ready();
      act(() => menu(root).click());

      screen.resize(844, 390);

      expect(expanded(root)).toBe("true");
    });

    it("closes when a touch screen is tall, as a tablet held upright is", async () => {
      const screen = fakeScreen(700, { height: 390, touch: true });
      const root = await ready();
      act(() => menu(root).click());

      screen.resize(1024, 768);

      expect(expanded(root)).toBe("false");
    });
  });

  it("is named in German", async () => {
    const root = await ready({ messages: de });

    expect(named(root.querySelector(".top-bar") as HTMLElement, "Menü").getAttribute("aria-expanded")).toBe("false");
  });
});

describe("keyboard and screen readers", () => {
  it("names the sidebar, its lists and sources, the search field and the filter icon, and the controls are native elements", async () => {
    const root = await ready();

    expect(root.querySelector("aside.sidebar")?.getAttribute("aria-label")).toBe("Main navigation");
    expect(root.querySelector(".sidebar nav")?.getAttribute("aria-label")).toBe("Postings");
    expect(root.querySelector(".sidebar .sources")?.getAttribute("aria-label")).toBe("Sources");
    expect(root.querySelector('.top-bar input[type="search"]')?.getAttribute("aria-label")).toBe("Search jobs");
    expect(root.querySelector("button.filter-toggle")?.getAttribute("aria-label")).toBe("Filters");
    expect(root.querySelector("button.refresh")?.getAttribute("aria-label")).toBe("Refresh");
    // Buttons and the search field are native, so that Tab reaches them; nothing is a clickable div.
    expect(root.querySelectorAll(".sidebar .nav-item")).toHaveLength(7);
    expect([...root.querySelectorAll(".sidebar .nav-item")].every((item) => item.tagName === "BUTTON")).toBe(true);
  });
});

describe("the layout in German", () => {
  it("has German names and texts for the new controls", async () => {
    const root = await ready({ messages: de });

    expect(root.querySelector("aside.sidebar")?.getAttribute("aria-label")).toBe("Hauptnavigation");
    expect(root.querySelector(".sidebar .group")?.textContent).toBe("Listen");
    expect(root.querySelector('.top-bar input[type="search"]')?.getAttribute("aria-label")).toBe("Jobs durchsuchen");
    expect(root.querySelector(".top-bar .age")?.textContent).toBe("gerade aktualisiert");
    expect(root.querySelector("button.filter-toggle")?.getAttribute("aria-label")).toBe("Filter");
    search(root, "analyst");
    await vi.waitFor(() => expect(root.querySelector("button.filter-toggle")?.getAttribute("aria-label")).toBe("Filter, 1 aktiv"));
  });
});

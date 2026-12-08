// @vitest-environment happy-dom
import { jobSummary, type FindResult, type FoundBoard } from "@job-radar/core";
import type { CompanyEntry } from "@job-radar/sources";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/components/App.js";
import { COMPANIES_STORAGE_KEY } from "../src/company-store.js";
import { de } from "../src/i18n/de.js";
import { en } from "../src/i18n/en.js";
import { radarView, type RadarView } from "../src/radar.js";
import { VIEW_STORAGE_KEY, type KeyValueStore } from "../src/view-settings.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const plugins = [fakeBoard("greenhouse", "Greenhouse"), fakeBoard("lever", "Lever")];
const systems = new Map(plugins.map(({ id, label }) => [id, label]));
const starter: CompanyEntry[] = [{ system: "lever", slug: "globex", name: "Globex" }];

/** Invented boards: the best match has the most jobs. */
const initech: FoundBoard = { system: "greenhouse", label: "Greenhouse", slug: "initech", name: "Initech", jobs: 4 };
const initrode: FoundBoard = { system: "lever", label: "Lever", slug: "initrode", name: "Initrode", jobs: 2 };

function found(...boards: FoundBoard[]): FindResult {
  return { boards, failures: [] };
}

/** A promise that the test settles itself. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/** The jobs of an invented company: one row per open job its board lists, named by the entry. */
function rowsOf(company: string, titles: string[]) {
  return titles.map((title, index) => jobSummary({ source: "greenhouse", nativeId: `${company}-${index}`, company, title, url: `https://greenhouse.invalid/${company}/${index}`, locations: ["Berlin"], workModel: "Hybrid" }));
}

/** The jobs the fake load returns for a company list: Globex and, once on the list, Initech and Initrode. */
function jobsFor(companies: readonly CompanyEntry[], outsideRegion = false) {
  const slugs = new Set(companies.map(({ slug }) => slug));
  return [
    ...(slugs.has("globex") ? rowsOf("Globex", ["QA Engineer", "Frontend Developer"]) : []),
    ...(slugs.has("initech") && !outsideRegion ? rowsOf("Initech", ["Backend Engineer", "Data Analyst", "Product Designer"]) : []),
    ...(slugs.has("initrode") && !outsideRegion ? rowsOf("Initrode", ["Shredder Operator"]) : []),
  ];
}

let container: HTMLElement | undefined;

function storageWith(extra: Record<string, string> = {}, filters: Record<string, unknown> = {}): KeyValueStore & { values: Map<string, string> } {
  return memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "", ...filters } }), ...extra });
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
  });
}

async function mount(options: { storage?: KeyValueStore; find?: ((query: string) => Promise<FindResult>) | null; messages?: typeof en; outsideRegion?: boolean } = {}) {
  const load = vi.fn<(region: unknown, companies: readonly CompanyEntry[]) => Promise<RadarView>>(async (_region, companies) =>
    radarView(plugins, { jobs: jobsFor(companies, options.outsideRegion), sources: [] }),
  );
  const find = vi.fn(options.find === null ? async () => found() : (options.find ?? (async () => found(initech, initrode))));
  container = document.createElement("div");
  document.body.append(container);
  render(
    <App
      load={load}
      messages={options.messages ?? en}
      storage={options.storage ?? storageWith()}
      markStore={memoryMarkStore()}
      starterCompanies={starter}
      systems={systems}
      {...(options.find === null ? {} : { find })}
    />,
    container,
  );
  await settle();
  await act(async () => container?.querySelector<HTMLButtonElement>("button.filter-toggle")?.click());
  return { root: container, load, find };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  if (container) render(null, container);
  container?.remove();
  container = undefined;
  vi.useRealTimers();
});

function field(root: HTMLElement): HTMLInputElement {
  const input = root.querySelector<HTMLInputElement>('.filter-card input[role="combobox"]');
  if (!input) throw new Error("No company field");
  return input;
}

async function type(root: HTMLElement, text: string): Promise<void> {
  await act(async () => {
    field(root).value = text;
    field(root).dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Lets the typing pause of 700 ms pass. */
async function pause(ms = 700): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
  await settle();
}

function titles(root: HTMLElement): string[] {
  return [...root.querySelectorAll("tbody tr")].map((row) => row.querySelector(".title .name")?.textContent ?? "");
}

function statusText(root: HTMLElement): string {
  // Tags become spaces, so that the text of neighbouring elements does not run together.
  return (root.querySelector(".company-field")?.innerHTML ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function chips(root: HTMLElement): string[] {
  return [...root.querySelectorAll(".active-filters button")].map((chip) => chip.getAttribute("aria-label") ?? "");
}

async function press(root: HTMLElement, name: string): Promise<void> {
  const button = [...root.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => (candidate.getAttribute("aria-label") ?? candidate.textContent) === name);
  if (!button) throw new Error(`No button "${name}"`);
  await act(async () => button.click());
  await settle();
}

function storedCompanies(storage: { values: Map<string, string> }): unknown {
  const text = storage.values.get(COMPANIES_STORAGE_KEY);
  return text === undefined ? undefined : JSON.parse(text);
}

describe("searching the job boards for a company", () => {
  it("starts after a typing pause, says that it searches and asks the finder once", async () => {
    const pending = deferred<FindResult>();
    const { root, find } = await mount({ find: () => pending.promise });

    await type(root, "Initech");
    expect(statusText(root)).toContain('No loaded jobs from "Initech".');
    expect(statusText(root)).not.toContain("Searching");
    await pause(699);
    expect(find).not.toHaveBeenCalled();
    await pause(1);

    expect(find).toHaveBeenCalledExactlyOnceWith("Initech");
    expect(statusText(root)).toContain('No loaded jobs from "Initech". Searching the job boards …');
  });

  it("restarts the pause with every keystroke", async () => {
    const { root, find } = await mount();

    await type(root, "Ini");
    await pause(500);
    await type(root, "Init");
    await pause(500);
    expect(find).not.toHaveBeenCalled();
    await pause(200);

    expect(find).toHaveBeenCalledExactlyOnceWith("Init");
  });

  it("does not search for a single character", async () => {
    const { root, find } = await mount();

    await type(root, "I");
    await pause(2000);

    expect(find).not.toHaveBeenCalled();
  });

  it("does not search while loaded jobs suggest companies, but offers to", async () => {
    const { root, find } = await mount();

    await type(root, "glo");
    await pause(2000);

    expect(find).not.toHaveBeenCalled();
    const options = [...root.querySelectorAll('.filter-card [role="option"]')];
    expect(options.map((option) => option.textContent)).toEqual(["Globex2", "Search the job boards"]);
  });

  it("searches on request even with suggestions, by click and by keyboard", async () => {
    const pending = deferred<FindResult>();
    const { root, find } = await mount({ find: () => pending.promise });
    await type(root, "glo");

    await act(async () => root.querySelector<HTMLElement>(".filter-card .search-boards")?.click());
    await settle();
    expect(find).toHaveBeenCalledExactlyOnceWith("glo");
    expect(statusText(root)).toContain("Searching …");

    await type(root, "glob");
    for (const key of ["ArrowDown", "Enter"]) {
      await act(async () => void field(root).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
    }
    await settle();
    expect(find).toHaveBeenLastCalledWith("glob");
  });

  it("adds the best board once, reloads the jobs, sets the filter and confirms with the counts", async () => {
    const storage = storageWith();
    const { root, load, find } = await mount({ storage });

    await type(root, "Initech");
    await pause();

    expect(find).toHaveBeenCalledOnce();
    expect(storedCompanies(storage)).toEqual([...starter, { system: "greenhouse", slug: "initech", name: "Initech" }]);
    expect(load.mock.lastCall?.[1]).toEqual([...starter, { system: "greenhouse", slug: "initech", name: "Initech" }]);
    expect(titles(root).sort()).toEqual(["Backend Engineer", "Data Analyst", "Product Designer"]);
    expect(field(root).value).toBe("Initech");
    expect(statusText(root)).toContain("Initech on Greenhouse has 4 open jobs. Added to your company list. In the list: 3 jobs.");
    await act(async () => root.querySelector<HTMLButtonElement>("button.filter-toggle")?.click());
    expect(chips(root)).toEqual(["Remove filter: Company: Initech"]);
  });

  it("says that the jobs load while they do", async () => {
    const reload = deferred<RadarView>();
    const storage = storageWith();
    const { root, load } = await mount({ storage });
    load.mockImplementationOnce(() => reload.promise);

    await type(root, "Initech");
    await pause();
    expect(statusText(root)).toContain("Added to your company list. Loading its jobs …");

    await act(async () => reload.resolve(radarView(plugins, { jobs: jobsFor([...starter, { system: "greenhouse", slug: "initech" }]), sources: [] })));
    await settle();
    expect(statusText(root)).toContain("In the list: 3 jobs.");
  });

  it("says when all of the company's jobs lie outside the chosen region", async () => {
    const { root } = await mount({ outsideRegion: true, storage: storageWith({}, { region: "us" }) });

    await type(root, "Initech");
    await pause();

    expect(statusText(root)).toContain("Initech on Greenhouse has 4 open jobs. Added to your company list. All of its jobs lie outside the chosen region.");
    expect(titles(root)).toEqual([]);
  });

  it("removes the added company and clears the filter on Undo", async () => {
    const storage = storageWith();
    const { root, load } = await mount({ storage });
    await type(root, "Initech");
    await pause();

    await press(root, "Undo");

    expect(storedCompanies(storage)).toEqual(starter);
    expect(load.mock.lastCall?.[1]).toEqual(starter);
    expect(field(root).value).toBe("");
    expect(titles(root).sort()).toEqual(["Frontend Developer", "QA Engineer"]);
    expect(statusText(root)).not.toContain("Undo");
    await act(async () => root.querySelector<HTMLButtonElement>("button.filter-toggle")?.click());
    expect(root.querySelector(".active-filters")).toBeNull();
  });

  it("offers the other boards found and adds one on its button", async () => {
    const storage = storageWith();
    const { root } = await mount({ storage });
    await type(root, "Initech");
    await pause();
    expect(statusText(root)).toContain("Also found: Initrode (Lever, 2 open jobs)");

    await press(root, "Add Initrode (Lever)");

    expect(storedCompanies(storage)).toEqual([...starter, { system: "greenhouse", slug: "initech", name: "Initech" }, { system: "lever", slug: "initrode", name: "Initrode" }]);
    expect(field(root).value).toBe("Initrode");
    expect(titles(root)).toEqual(["Shredder Operator"]);
    expect(statusText(root)).toContain("Initrode on Lever has 2 open jobs. Added to your company list. In the list: 1 job.");
    // The board that was chosen first stays on the list and is offered as such; Undo takes back both.
    expect(statusText(root)).toContain("Also found: Initech (Greenhouse, 4 open jobs) On your list");
    await press(root, "Undo");
    expect(storedCompanies(storage)).toEqual(starter);
  });

  it("does not add a company that is on the list already, but sets the filter", async () => {
    const storage = storageWith({ [COMPANIES_STORAGE_KEY]: JSON.stringify([...starter, { system: "greenhouse", slug: "initech", name: "Initech" }]) });
    const globex: FoundBoard = { system: "lever", label: "Lever", slug: "globex", name: "Globex", jobs: 2 };
    const { root, load } = await mount({ storage, find: async () => found(globex) });
    const loads = load.mock.calls.length;

    await type(root, "Globex Corp");
    await pause();

    expect(storedCompanies(storage)).toEqual([...starter, { system: "greenhouse", slug: "initech", name: "Initech" }]);
    expect(load.mock.calls.length).toBe(loads);
    expect(field(root).value).toBe("Globex");
    expect(titles(root).sort()).toEqual(["Frontend Developer", "QA Engineer"]);
    expect(statusText(root)).toContain("Globex on Lever has 2 open jobs. Already on your company list. In the list: 2 jobs.");
    // Nothing was added, so there is nothing to undo.
    expect(statusText(root)).not.toContain("Undo");
  });

  it("says that no board has the company, with a hint and how many boards could not be asked", async () => {
    const { root } = await mount({ find: async () => ({ boards: [], failures: [{ system: "lever", slug: "umbrella", code: "NETWORK", message: "offline" }, { system: "greenhouse", slug: "umbrella", code: "NETWORK", message: "offline" }] }) });

    await type(root, "Umbrella");
    await pause();

    expect(statusText(root)).toContain('No job board lists open jobs for "Umbrella". Try the name from the company\'s careers URL.');
    expect(statusText(root)).toContain("2 boards could not be checked");
    expect(field(root).value).toBe("Umbrella");
  });

  it("says that the search failed and adds nothing", async () => {
    const storage = storageWith();
    const { root } = await mount({ storage, find: async () => Promise.reject(new Error("Name a company")) });

    await type(root, "Umbrella");
    await pause();

    expect(statusText(root)).toContain("The search of the job boards failed: Name a company");
    expect(root.querySelector('.company-field [role="alert"]')).not.toBeNull();
    expect(storedCompanies(storage)).toBeUndefined();
  });

  it("never lets an outdated result override a newer query", async () => {
    const first = deferred<FindResult>();
    const second = deferred<FindResult>();
    const answers = [first, second];
    const storage = storageWith();
    const { root, find } = await mount({ storage, find: () => answers.shift()?.promise ?? Promise.reject(new Error("unexpected")) });

    await type(root, "Initech");
    await pause();
    await type(root, "Initrode");
    await pause();
    expect(find).toHaveBeenCalledTimes(2);

    await act(async () => second.resolve(found(initrode)));
    await settle();
    await act(async () => first.resolve(found(initech)));
    await settle();

    expect(field(root).value).toBe("Initrode");
    expect(statusText(root)).toContain("Initrode on Lever");
    expect(storedCompanies(storage)).toEqual([...starter, { system: "lever", slug: "initrode", name: "Initrode" }]);
  });

  it("drops a running search when the user types a name the loaded jobs know", async () => {
    const pending = deferred<FindResult>();
    const storage = storageWith();
    const { root } = await mount({ storage, find: () => pending.promise });
    await type(root, "Initech");
    await pause();

    await type(root, "glo");
    await act(async () => pending.resolve(found(initech)));
    await settle();

    expect(storedCompanies(storage)).toBeUndefined();
    expect(statusText(root)).not.toContain("Initech on Greenhouse");
  });

  it("does not search when the user leaves the field during the pause", async () => {
    const { root, find } = await mount();

    await type(root, "Initech");
    await act(async () => void field(root).dispatchEvent(new Event("blur")));
    await pause(2000);
    expect(find).not.toHaveBeenCalled();

    await type(root, "Initech");
    await act(async () => void field(root).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    await pause(2000);
    expect(find).not.toHaveBeenCalled();
  });

  it("says that the suggestions are open only while the list has entries", async () => {
    const { root } = await mount();

    await type(root, "glo");
    expect(field(root).getAttribute("aria-expanded")).toBe("true");
    await type(root, "Initech");
    expect(field(root).getAttribute("aria-expanded")).toBe("false");
  });

  it("drops the confirmation and Undo when the company chip is removed", async () => {
    const storage = storageWith();
    const { root } = await mount({ storage });
    await type(root, "Initech");
    await pause();
    expect(statusText(root)).toContain("Undo");

    await act(async () => root.querySelector<HTMLButtonElement>("button.filter-toggle")?.click());
    await press(root, "Remove filter: Company: Initech");
    await act(async () => root.querySelector<HTMLButtonElement>("button.filter-toggle")?.click());

    expect(field(root).value).toBe("");
    expect(statusText(root)).not.toContain("Undo");
    expect(statusText(root)).not.toContain("Initech on Greenhouse");
    expect(storedCompanies(storage)).toEqual([...starter, { system: "greenhouse", slug: "initech", name: "Initech" }]);
  });

  it("keeps the answer of a search when a reload makes the company known", async () => {
    const { root, load, find } = await mount({ find: async () => found() });
    await type(root, "Umbrella");
    await pause();
    expect(statusText(root)).toContain('No job board lists open jobs for "Umbrella".');
    load.mockImplementation(async (_region, companies) => radarView(plugins, { jobs: [...jobsFor(companies), ...rowsOf("Umbrella", ["Chemist"])], sources: [] }));

    await press(root, "Refresh");
    await pause(2000);

    expect(statusText(root)).toContain('No job board lists open jobs for "Umbrella".');
    expect(find).toHaveBeenCalledOnce();
  });

  it("does not search where the app has no finder, and says that nothing matches", async () => {
    const { root, find } = await mount({ find: null });

    await type(root, "Initech");
    await pause(2000);

    expect(find).not.toHaveBeenCalled();
    expect(statusText(root)).toContain('No loaded jobs from "Initech".');
    expect(statusText(root)).not.toContain("Searching");
  });

  it("is worded in German", async () => {
    const { root } = await mount({ messages: de });

    await type(root, "Initech");
    await pause();

    expect(statusText(root)).toContain("Initech bei Greenhouse hat 4 offene Stellen. Zu deiner Firmenliste hinzugefügt. In der Liste: 3 Jobs.");
    expect(statusText(root)).toContain("Auch gefunden: Initrode (Lever, 2 offene Stellen)");
    expect(root.textContent).toContain("Rückgängig");
  });
});

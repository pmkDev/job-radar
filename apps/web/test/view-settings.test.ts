import { describe, expect, it } from "vitest";
import { DEFAULT_FILTERS } from "../src/job-filters.js";
import { DEFAULT_SORT } from "../src/job-sort.js";
import { DEFAULT_VIEW, loadViewSettings, saveViewSettings, VIEW_STORAGE_KEY, type KeyValueStore, type ViewSettings } from "../src/view-settings.js";

/** A storage that keeps its values in a map, like the browser's. */
function memoryStorage(initial: Record<string, string> = {}): KeyValueStore & { values: Map<string, string> } {
  const values = new Map(Object.entries(initial));
  return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => void values.set(key, value) };
}

const chosen: ViewSettings = {
  filters: {
    region: "europe",
    workModel: "remote",
    roles: ["backend", "data"],
    text: "platform",
    department: "Platform",
    employmentType: "Full-time",
    maxAgeDays: 30,
    salaryGiven: true,
    sources: ["fakeboard", "otherboard"],
    company: "Acme Widgets",
  },
  sort: { key: "compensation", direction: "desc" },
  markView: "applied",
};

describe("view settings", () => {
  it("start as DACH or remote, newest first, with the open postings", () => {
    expect(DEFAULT_VIEW).toEqual({ filters: DEFAULT_FILTERS, sort: DEFAULT_SORT, markView: "open" });
    expect(loadViewSettings(memoryStorage())).toEqual(DEFAULT_VIEW);
    expect(loadViewSettings(undefined)).toEqual(DEFAULT_VIEW);
  });

  it("come back after a reload", () => {
    const storage = memoryStorage();
    saveViewSettings(storage, chosen);

    expect(loadViewSettings(storage)).toEqual(chosen);
  });

  it("keep the selected role variant, and none when it is missing or no text", () => {
    const storage = memoryStorage();
    saveViewSettings(storage, { ...chosen, variantId: "platform" });
    expect(loadViewSettings(storage).variantId).toBe("platform");

    saveViewSettings(storage, chosen);
    expect(loadViewSettings(storage).variantId).toBeUndefined();
    storage.values.set(VIEW_STORAGE_KEY, JSON.stringify({ variantId: 7 }));
    expect(loadViewSettings(storage).variantId).toBeUndefined();
    storage.values.set(VIEW_STORAGE_KEY, JSON.stringify({ variantId: "" }));
    expect(loadViewSettings(storage).variantId).toBeUndefined();
  });

  it("are stored under one key as JSON", () => {
    const storage = memoryStorage();
    saveViewSettings(storage, chosen);

    expect([...storage.values.keys()]).toEqual([VIEW_STORAGE_KEY]);
    expect(JSON.parse(storage.values.get(VIEW_STORAGE_KEY) ?? "")).toEqual(chosen);
  });

  it.each(["", "not json", "null", "[]", "42", '"text"'])("fall back to the defaults for the stored text %j", (text) => {
    expect(loadViewSettings(memoryStorage({ [VIEW_STORAGE_KEY]: text }))).toEqual(DEFAULT_VIEW);
  });

  it("fall back to the default for each field that is not valid and keep the valid ones", () => {
    const stored = {
      filters: {
        region: 7,
        workModel: "sideways",
        roles: ["backend", 3, null, "data"],
        text: "platform",
        department: ["Platform"],
        employmentType: "Full-time",
        maxAgeDays: -3,
        salaryGiven: "yes",
        sources: ["fakeboard", 3, "", "fakeboard"],
        extra: "ignored",
      },
      sort: { key: "salary", direction: "desc" },
    };
    const loaded = loadViewSettings(memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify(stored) }));

    expect(loaded).toEqual({
      filters: {
        ...DEFAULT_FILTERS,
        roles: ["backend", "data"],
        text: "platform",
        employmentType: "Full-time",
        sources: ["fakeboard"],
      },
      sort: DEFAULT_SORT,
      markView: "open",
    });
  });

  it("keep the company filter after a reload and start without one for settings stored before it existed", () => {
    const load = (filters: unknown) => loadViewSettings(memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters }) })).filters.company;

    expect(load({ company: "Acme Widgets" })).toBe("Acme Widgets");
    expect(load({ region: "europe" })).toBe("");
    expect(load({ company: 7 })).toBe("");
  });

  it("read a single source stored by an earlier version as a list of one", () => {
    const load = (filters: unknown) => loadViewSettings(memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters }) })).filters.sources;

    expect(load({ source: "fakeboard" })).toEqual(["fakeboard"]);
    expect(load({ source: "" })).toEqual([]);
    expect(load({ source: 4 })).toEqual([]);
    expect(load({ source: "old", sources: ["new"] })).toEqual(["new"]);
    expect(load({})).toEqual([]);
  });

  it("keep the chosen list of postings and fall back to the open ones for an unknown list", () => {
    const load = (markView: unknown) => loadViewSettings(memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ markView }) })).markView;

    expect([load("hidden"), load("all"), load("starred"), load(3)]).toEqual(["hidden", "all", "open", "open"]);
  });

  it("keep a sort key and drop a direction that is not valid", () => {
    const stored = { sort: { key: "title", direction: "up" } };
    expect(loadViewSettings(memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify(stored) })).sort).toEqual({ key: "title", direction: "asc" });
  });

  it("accept an empty region, which means jobs anywhere", () => {
    const stored = { filters: { region: "" } };
    expect(loadViewSettings(memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify(stored) })).filters.region).toBe("");
  });

  it("do not fail when the storage does", () => {
    const broken: KeyValueStore = {
      getItem: () => {
        throw new Error("storage is blocked");
      },
      setItem: () => {
        throw new Error("quota exceeded");
      },
    };

    expect(loadViewSettings(broken)).toEqual(DEFAULT_VIEW);
    expect(() => saveViewSettings(broken, chosen)).not.toThrow();
  });

  it("are not saved without a storage", () => {
    expect(() => saveViewSettings(undefined, chosen)).not.toThrow();
  });
});

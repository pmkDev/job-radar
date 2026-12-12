import { labelStoreOn, memoryDocumentStore, parseLabelDataset, parseProfileText, type Profile } from "@job-radar/core";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { AI_ENDPOINTS_STORAGE_KEY } from "../src/ai-endpoints.js";
import { AI_KEY_VARS } from "../src/ai-keys.js";
import { AI_TASKS_STORAGE_KEY } from "../src/ai-task-settings.js";
import { COMPANIES_STORAGE_KEY } from "../src/company-store.js";
import { indexedDbProfileStore } from "../src/indexeddb-profile-store.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import { exportLocalData, importLocalData } from "../src/local-data.js";
import { webLocalDataStores } from "../src/local-data-stores.js";
import { markPosting, NO_MARKS } from "../src/marks.js";
import { exportProfileFile, parseProfileFile } from "../src/profile-file.js";
import { SETTINGS_STORAGE_KEY } from "../src/radar-settings.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import { jobRow } from "./support/job-rows.js";
import { KEY, OTHER_KEY } from "./support/keyed-plugin.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";

const NOW = Date.UTC(2026, 11, 6, 12);
const AI_KEY = "placeholder-ai-key";
const example = (): Profile => parseProfileText(readFileSync(fileURLToPath(new URL("../../../profile.example.json", import.meta.url)), "utf8"));

/** A browser with a profile, marks, view, settings and keys, as one visit leaves it. */
async function filledBrowser() {
  const storage = memoryStorage({
    [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "dach", text: "engineer" }, sort: { key: "company", direction: "desc" }, markView: "interesting" }),
    // A careless writer left a key next to the settings; the allowlist of the settings loader keeps it out of the file.
    [SETTINGS_STORAGE_KEY]: JSON.stringify({ setupDone: true, sources: ["fakeboard"], sourceSettings: { fakeboard: { maxAgeDays: 7 } }, freshnessHours: { fakeboard: 3 }, apiKey: KEY }),
    [AI_TASKS_STORAGE_KEY]: JSON.stringify({ extraction: { provider: "browser", enabled: false } }),
    [AI_ENDPOINTS_STORAGE_KEY]: JSON.stringify({ ollama: "http://localhost:11500" }),
    [COMPANIES_STORAGE_KEY]: JSON.stringify([{ system: "greenhouse", slug: "globex", name: "Globex" }]),
    [KEYS_STORAGE_KEY]: JSON.stringify({ JOB_RADAR_FEED_API_KEY: KEY, JOB_RADAR_OTHER_API_KEY: OTHER_KEY, [AI_KEY_VARS.anthropic]: AI_KEY }),
  });
  const marks = memoryMarkStore(markPosting(NO_MARKS, jobRow({ id: "fakeboard:a1", title: "Backend Engineer" }), "interesting", "2026-12-01"));
  const profileStore = indexedDbProfileStore(new IDBFactory());
  const profile = await profileStore.save(example());
  return { storage, marks, profileStore, profile };
}

const storesOf = (browser: { storage: ReturnType<typeof memoryStorage>; marks: ReturnType<typeof memoryMarkStore>; profileStore: ReturnType<typeof indexedDbProfileStore> }) =>
  webLocalDataStores({ storage: browser.storage, markStore: browser.marks, profileStore: browser.profileStore, customEndpoints: true });

describe("the local data of the web app", () => {
  it("restores the profile and its variants equal to the original, and the rest, into an empty browser", async () => {
    const original = await filledBrowser();
    const text = await exportLocalData(storesOf(original), NOW);

    const empty = { storage: memoryStorage(), marks: memoryMarkStore(), profileStore: indexedDbProfileStore(new IDBFactory()) };
    const result = await importLocalData(storesOf(empty), text);

    expect(result.restored).toEqual(["profile", "marks", "view", "settings", "ai-tasks", "ai-endpoints", "companies"]);
    await expect(empty.profileStore.load()).resolves.toEqual(original.profile);
    expect((await empty.profileStore.load())?.variants).toEqual(original.profile.variants);
    expect(empty.marks.saved).toEqual(original.marks.saved);
    expect(JSON.parse(empty.storage.values.get(VIEW_STORAGE_KEY)!)).toMatchObject({ filters: { region: "dach", text: "engineer" }, markView: "interesting" });
    expect(JSON.parse(empty.storage.values.get(SETTINGS_STORAGE_KEY)!)).toMatchObject({ setupDone: true, sources: ["fakeboard"], sourceSettings: { fakeboard: { maxAgeDays: 7 } } });
    expect(JSON.parse(empty.storage.values.get(COMPANIES_STORAGE_KEY)!)).toEqual([{ system: "greenhouse", slug: "globex", name: "Globex" }]);
    expect(JSON.parse(empty.storage.values.get(AI_ENDPOINTS_STORAGE_KEY)!)).toEqual({ ollama: "http://localhost:11500/v1" });
  });

  it("contains no AI key and no source key, wherever the browser stored one", async () => {
    const browser = await filledBrowser();
    const text = await exportLocalData(storesOf(browser), NOW);

    for (const secret of [KEY, OTHER_KEY, AI_KEY]) expect(text).not.toContain(secret);
    expect(text).not.toContain("JOB_RADAR_");
    expect(text).not.toContain(KEYS_STORAGE_KEY);
    // Importing it does not touch the key entry either.
    const target = memoryStorage({ [KEYS_STORAGE_KEY]: JSON.stringify({ JOB_RADAR_FEED_API_KEY: "placeholder-kept" }) });
    await importLocalData(webLocalDataStores({ storage: target, markStore: memoryMarkStore() }), text);
    expect(target.values.get(KEYS_STORAGE_KEY)).toBe(JSON.stringify({ JOB_RADAR_FEED_API_KEY: "placeholder-kept" }));
  });

  it("has no section for what it holds nothing of", async () => {
    const text = await exportLocalData(webLocalDataStores({ storage: memoryStorage(), markStore: memoryMarkStore(), profileStore: indexedDbProfileStore(new IDBFactory()) }), NOW);

    expect(JSON.parse(text).stores).toEqual({});
  });

  it("changes nothing for a file with a damaged profile, a newer profile schema or a damaged section of another store", async () => {
    const browser = await filledBrowser();
    const good = JSON.parse(await exportLocalData(storesOf(browser), NOW));
    const before = JSON.stringify([...browser.storage.values]);
    const cases: [string, Record<string, unknown>][] = [
      ["profile", { ...good.stores.profile, profileVersion: "three" }],
      ["profile", { ...good.stores.profile, schemaVersion: good.stores.profile.schemaVersion + 1 }],
      ["marks", { version: 1, marks: [{ id: "x" }] }],
      ["companies", [{ system: "no-such-system", slug: "x" }] as never],
      ["view", "a text" as never],
    ];
    for (const [id, section] of cases) {
      const file = JSON.stringify({ ...good, stores: { ...good.stores, view: { filters: { text: "changed" } }, [id]: section } });
      await expect(importLocalData(storesOf(browser), file)).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    }

    expect(JSON.stringify([...browser.storage.values])).toBe(before);
    await expect(browser.profileStore.load()).resolves.toEqual(browser.profile);
    expect(browser.marks.saved.marks).toHaveLength(1);
  });

  it("replaces an existing profile and never lowers its version", async () => {
    const browser = await filledBrowser();
    const text = await exportLocalData(storesOf(browser), NOW);
    const other = { storage: memoryStorage(), marks: memoryMarkStore(), profileStore: indexedDbProfileStore(new IDBFactory()) };
    const newest = await other.profileStore.save(await other.profileStore.save(await other.profileStore.save(example())));

    await importLocalData(storesOf(other), text);

    const stored = await other.profileStore.load();
    expect(stored?.variants).toEqual(browser.profile.variants);
    expect(stored?.profileVersion).toBeGreaterThan(newest.profileVersion);
  });

  it("rejects a malformed view, settings, ai-tasks or ai-endpoints section by name and changes nothing", async () => {
    const browser = await filledBrowser();
    const good = JSON.parse(await exportLocalData(storesOf(browser), NOW));
    const before = JSON.stringify([...browser.storage.values]);
    const cases: [string, unknown][] = [
      ["view", { ...good.stores.view, markView: "nonsense" }],
      ["view", { ...good.stores.view, filters: { ...good.stores.view.filters, maxAgeDays: -3 } }],
      ["view", { ...good.stores.view, sort: { key: "bogus", direction: "asc" } }],
      ["settings", { ...good.stores.settings, setupDone: "yes" }],
      ["settings", { ...good.stores.settings, freshnessHours: { fakeboard: 9999 } }],
      ["settings", { ...good.stores.settings, sourceSettings: "broken" }],
      ["ai-tasks", { ...good.stores["ai-tasks"], extraction: { provider: "no-such-provider", model: "x", enabled: true, costLimitUsd: 1 } }],
      ["ai-tasks", { ...good.stores["ai-tasks"], extraction: { ...good.stores["ai-tasks"].extraction, costLimitUsd: -1 } }],
      ["ai-endpoints", { ollama: 42 }],
      ["ai-endpoints", { ollama: "not a url" }],
    ];
    for (const [id, section] of cases) {
      const file = JSON.stringify({ ...good, stores: { ...good.stores, companies: [], [id]: section } });
      await expect(importLocalData(storesOf(browser), file)).rejects.toThrow(new RegExp(`The data "${id}" in the file cannot be used, nothing was changed`));
    }

    expect(JSON.stringify([...browser.storage.values])).toBe(before);
  });

  it("still takes a custom AI endpoint on the published page and leaves it out", async () => {
    const browser = await filledBrowser();
    const file = JSON.stringify({ format: "job-radar-export", formatVersion: 1, exportedAt: "2026-12-06T12:00:00.000Z", stores: { "ai-endpoints": { ollama: "http://localhost:11500/v1" } } });

    const result = await importLocalData(webLocalDataStores({ storage: browser.storage, markStore: browser.marks, customEndpoints: false }), file);

    expect(result.restored).toEqual(["ai-endpoints"]);
    expect(JSON.parse(browser.storage.getItem(AI_ENDPOINTS_STORAGE_KEY) ?? "null")).toEqual({});
  });

  it("does not report a section as restored when the browser storage refuses it", async () => {
    const browser = await filledBrowser();
    const text = await exportLocalData(storesOf(browser), NOW);
    const full = { getItem: () => null, setItem: () => { throw new Error("quota"); } };

    await expect(importLocalData(webLocalDataStores({ storage: full, markStore: memoryMarkStore() }), text)).rejects.toThrow(/"view" could not be written/);
  });

  it("keeps a custom AI endpoint out where none is allowed", async () => {
    const browser = await filledBrowser();
    const text = await exportLocalData(webLocalDataStores({ storage: browser.storage, markStore: browser.marks, customEndpoints: false }), NOW);

    expect(JSON.parse(text).stores["ai-endpoints"]).toEqual({});
  });
});

describe("the profile file", () => {
  it("parses with the core profile parser and round-trips", async () => {
    const { profile } = await filledBrowser();
    const text = exportProfileFile(profile);

    expect(parseProfileText(text)).toEqual(profile);
    expect(parseProfileFile(text)).toEqual(profile);
  });

  it("reports a file that is no JSON, damaged or from a newer schema version", () => {
    const profile = example();
    expect(() => parseProfileFile("{ nope")).toThrow(/not valid JSON/);
    expect(() => parseProfileFile(JSON.stringify({ ...profile, profileVersion: "three" }))).toThrow(/profileVersion/);
    expect(() => parseProfileFile(JSON.stringify({ ...profile, schemaVersion: profile.schemaVersion + 1 }))).toThrow(/newer version/);
  });
});

describe("the labels in the local data of the web app", () => {
  const invented = (variantId: string) => ({
    variantId,
    postingId: "fakeboard:p1",
    rating: 2 as const,
    ratedOn: "2026-12-01",
    snapshot: { id: "fakeboard:p1", sourceId: "fakeboard", source: "Fake Board", company: "Acme Widgets", title: "Platform Engineer", locations: ["Berlin"], workModel: "hybrid" as const, remote: false, text: "Invented text." },
  });

  it("restores the labels and the criteria equal to the original, and carries no key", async () => {
    const original = await filledBrowser();
    const labelStore = labelStoreOn(memoryDocumentStore());
    await labelStore.rate(invented("backend"));
    await labelStore.rate(invented("data"));
    await labelStore.setCriteria("3 = apply today");
    const text = await exportLocalData(webLocalDataStores({ storage: original.storage, markStore: original.marks, profileStore: original.profileStore, labelStore, customEndpoints: true }), NOW);

    for (const secret of [KEY, OTHER_KEY, AI_KEY]) expect(text).not.toContain(secret);
    expect(parseLabelDataset(JSON.parse(text).stores.labels)).toEqual(await labelStore.dataset());

    const target = labelStoreOn(memoryDocumentStore());
    await target.rate(invented("stale"));
    const result = await importLocalData(webLocalDataStores({ storage: memoryStorage(), markStore: memoryMarkStore(), labelStore: target }), text);
    expect(result.restored).toContain("labels");
    await expect(target.dataset()).resolves.toEqual(await labelStore.dataset());
  });

  it("has no section when there are no labels and no criteria, and keeps the labels when the file has none", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    const text = await exportLocalData(webLocalDataStores({ storage: memoryStorage(), markStore: memoryMarkStore(), labelStore }), NOW);
    expect(JSON.parse(text).stores).not.toHaveProperty("labels");

    await labelStore.rate(invented("backend"));
    await importLocalData(webLocalDataStores({ storage: memoryStorage(), markStore: memoryMarkStore(), labelStore }), text);
    await expect(labelStore.list()).resolves.toHaveLength(1);
  });

  it("changes nothing when the labels section is invalid", async () => {
    const labelStore = labelStoreOn(memoryDocumentStore());
    await labelStore.rate(invented("backend"));
    const before = await labelStore.dataset();
    const file = JSON.stringify({ format: "job-radar-export", formatVersion: 1, exportedAt: "2026-12-06T12:00:00.000Z", stores: { labels: { schemaVersion: 9, criteria: "", labels: [] } } });
    await expect(importLocalData(webLocalDataStores({ storage: memoryStorage(), markStore: memoryMarkStore(), labelStore }), file)).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    await expect(labelStore.dataset()).resolves.toEqual(before);
  });
});

// @vitest-environment happy-dom
import { findRegion, jobSummary, memoryDocumentStore, openPositionStoreOn, type OpenPositionEntry, type OpenPositionStore } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_KEY_VARS } from "../src/ai-keys.js";
import { App } from "../src/components/App.js";
import { de } from "../src/i18n/de.js";
import { en } from "../src/i18n/en.js";
import { indexedDbDatabase } from "../src/indexeddb-database.js";
import { documentStoreIn } from "../src/indexeddb-document-store.js";
import { indexedDbOpenPositionStore, indexedDbProfileStore, userDataDatabase } from "../src/indexeddb-profile-store.js";
import { KEYS_STORAGE_KEY } from "../src/key-store.js";
import { exportLocalData, importLocalData } from "../src/local-data.js";
import { webLocalDataStores } from "../src/local-data-stores.js";
import { loadRadar, radarView, type RadarView } from "../src/radar.js";
import { VIEW_STORAGE_KEY } from "../src/view-settings.js";
import { boardBody, fakeBoard } from "./support/fake-plugins.js";
import { jobRow } from "./support/job-rows.js";
import { memoryMarkStore } from "./support/memory-mark-store.js";
import { memoryStorage } from "./support/memory-storage.js";
import { sourceLine } from "./support/radar-view.js";

/** The clock of the examples: 2026-12-12, noon. */
const NOW = Date.UTC(2026, 11, 12, 12);
const NORTHWIND = "name:northwindrobotics";
const entries = (...pairs: [string, number][]): OpenPositionEntry[] => pairs.map(([day, open]) => ({ day, open }));

describe("the open-position history in the browser database", () => {
  it("holds one count per company and day across reopened stores, as after a reload", async () => {
    const factory = new IDBFactory();
    await indexedDbOpenPositionStore(factory).record([{ company: NORTHWIND, open: 4 }], "2026-12-01");
    await indexedDbOpenPositionStore(factory).record([{ company: NORTHWIND, open: 6 }], "2026-12-01");
    await indexedDbOpenPositionStore(factory).record([{ company: NORTHWIND, open: 7 }], "2026-12-08");
    await expect(indexedDbOpenPositionStore(factory).entries(NORTHWIND)).resolves.toEqual(entries(["2026-12-01", 6], ["2026-12-08", 7]));
  });

  it("adds the store to a database that is at version 4 and keeps what it holds", async () => {
    const factory = new IDBFactory();
    const older = [
      { name: "profile", since: 1 },
      { name: "labels", since: 2 },
      { name: "vectors", since: 3 },
      { name: "rerank-results", since: 4 },
    ];
    await documentStoreIn(indexedDbDatabase("job-radar-data", older, factory), "labels").put("kept", { note: "kept" });
    await indexedDbOpenPositionStore(factory).record([{ company: NORTHWIND, open: 1 }], "2026-12-01");
    await expect(documentStoreIn(userDataDatabase(factory), "labels").get("kept")).resolves.toEqual({ note: "kept" });
    await expect(indexedDbOpenPositionStore(factory).entries(NORTHWIND)).resolves.toEqual(entries(["2026-12-01", 1]));
  });
});

describe("the open positions of a radar run", () => {
  const board = fakeBoard("fakeboard", "Fake Board");
  const companies = [
    { system: "fakeboard", slug: "northwind", name: "Northwind Robotics" },
    { system: "fakeboard", slug: "globex", name: "Globex Labs" },
  ];
  const transportFor = (failing: readonly string[] = []) => async ({ url }: { url: string }) => {
    if (failing.includes(url)) return { status: 500, text: "", headers: {}, bytes: 0 };
    const text = url.endsWith("northwind") ? boardBody([{ id: "n1", title: "Backend" }, { id: "n2", title: "Designer" }]) : boardBody([{ id: "g1", title: "Analyst" }]);
    return { status: 200, text, headers: {}, bytes: text.length };
  };

  it("counts the positions of each company, and nothing when the source did not answer fully", async () => {
    const full = await loadRadar({ plugins: [board], companies, transport: transportFor() });
    expect(full.openPositions).toEqual([
      { company: "name:northwindrobotics", open: 2 },
      { company: "name:globexlabs", open: 1 },
    ]);
    const partial = await loadRadar({ plugins: [board], companies, transport: transportFor(["https://fakeboard.invalid/globex"]) });
    expect(partial.openPositions).toEqual([]);
  });

  it("still counts a complete board under the default region filter, which leaves jobs out of the view", async () => {
    const region = findRegion("dach-or-remote");
    const transport = async ({ url }: { url: string }) => {
      const text = boardBody(url.endsWith("northwind") ? [{ id: "n1", title: "Backend", locations: ["Berlin"] }, { id: "n2", title: "Designer", locations: ["Austin, TX"] }] : [{ id: "g1", title: "Analyst", locations: ["Austin, TX"] }]);
      return { status: 200, text, headers: {}, bytes: text.length };
    };
    const view = await loadRadar({ plugins: [board], companies, transport, ...(region ? { region } : {}) });
    expect(view.rows).toHaveLength(1);
    expect(view.openPositions).toEqual([
      { company: "name:northwindrobotics", open: 2 },
      { company: "name:globexlabs", open: 1 },
    ]);
  });

  it("counts zero for a company whose board is listed but empty", async () => {
    const transport = async ({ url }: { url: string }) => {
      const text = boardBody(url.endsWith("northwind") ? [{ id: "n1", title: "Backend" }] : []);
      return { status: 200, text, headers: {}, bytes: text.length };
    };
    const view = await loadRadar({ plugins: [board], companies, transport });
    expect(view.openPositions).toEqual([
      { company: "name:northwindrobotics", open: 1 },
      { company: "name:globexlabs", open: 0 },
    ]);
  });
});

describe("the open-position history in the backup", () => {
  it("survives an export and import round trip, with no key and nothing but identities, days and counts", async () => {
    const source = indexedDbOpenPositionStore(new IDBFactory());
    await source.record([{ company: NORTHWIND, open: 4 }, { company: "board:fakeboard:globex", open: 1 }], "2026-12-01");
    await source.record([{ company: NORTHWIND, open: 9 }], "2026-12-08");
    const storage = memoryStorage({ [KEYS_STORAGE_KEY]: JSON.stringify({ [AI_KEY_VARS.anthropic]: "placeholder-ai-key" }) });
    const text = await exportLocalData(webLocalDataStores({ storage, markStore: memoryMarkStore(), openPositionStore: source }), NOW);

    expect(text).not.toContain("placeholder-ai-key");
    expect(text).not.toContain("JOB_RADAR_");
    expect(JSON.parse(text).stores["open-positions"]).toEqual({
      schemaVersion: 1,
      companies: [
        { company: "board:fakeboard:globex", entries: [{ day: "2026-12-01", open: 1 }] },
        { company: NORTHWIND, entries: [{ day: "2026-12-01", open: 4 }, { day: "2026-12-08", open: 9 }] },
      ],
    });

    const target = indexedDbOpenPositionStore(new IDBFactory());
    await target.record([{ company: "name:stale", open: 1 }], "2026-11-01");
    const result = await importLocalData(webLocalDataStores({ storage: memoryStorage(), markStore: memoryMarkStore(), openPositionStore: target }), text);
    expect(result.restored).toContain("open-positions");
    await expect(target.dataset()).resolves.toEqual(await source.dataset());
  });

  it("has no section while the history is empty, and changes nothing when the section is invalid", async () => {
    const store = openPositionStoreOn(memoryDocumentStore());
    const stores = webLocalDataStores({ storage: memoryStorage(), markStore: memoryMarkStore(), openPositionStore: store });
    expect(JSON.parse(await exportLocalData(stores, NOW)).stores).not.toHaveProperty("open-positions");

    await store.record([{ company: NORTHWIND, open: 4 }], "2026-12-01");
    const before = await store.dataset();
    const file = JSON.stringify({ format: "job-radar-export", formatVersion: 1, exportedAt: "2026-12-12T12:00:00.000Z", stores: { "open-positions": { schemaVersion: 1, companies: [{ company: NORTHWIND, entries: [{ day: "2026-12-01", open: -1 }] }] } } });
    await expect(importLocalData(stores, file)).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    await expect(store.dataset()).resolves.toEqual(before);
  });
});

describe("the open positions on the detail page", () => {
  let container: HTMLElement | undefined;
  afterEach(() => {
    if (container) render(null, container);
    container?.remove();
    container = undefined;
    vi.restoreAllMocks();
  });

  /** The invented posting the page opens; its company is Northwind Robotics. */
  const posting = jobSummary({ source: "fakeboard", nativeId: "n1", company: "Northwind Robotics", title: "Backend Engineer", url: "https://fakeboard.invalid/northwind/n1", board: "northwind" });
  const row = jobRow({ id: posting.id, company: "Northwind Robotics", title: "Backend Engineer", url: posting.url });
  const liveView = (): RadarView => radarView([fakeBoard("fakeboard", "Fake Board")], { sources: [], jobs: [posting] });

  async function mount(store: OpenPositionStore, view: RadarView, messages: typeof en = en): Promise<HTMLElement> {
    container = document.createElement("div");
    document.body.append(container);
    const storage = memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ markView: "open", filters: { region: "" } }) });
    render(<App load={async () => view} messages={messages} storage={storage} markStore={memoryMarkStore()} openPositionStore={store} now={() => NOW} />, container);
    await vi.waitFor(() => expect(container?.querySelectorAll("tbody tr").length).toBeGreaterThan(0));
    act(() => container?.querySelector<HTMLElement>("tbody tr")?.click());
    return container;
  }
  const section = (root: HTMLElement) => root.querySelector(".detail-open-positions");

  it("states the trend of the company's open positions", async () => {
    const store = openPositionStoreOn(memoryDocumentStore());
    for (const [day, open] of [["2026-11-14", 7], ["2026-11-28", 9], ["2026-12-12", 12]] as const) await store.record([{ company: NORTHWIND, open }], day);
    const view: RadarView = { rows: [row], sources: [sourceLine("fakeboard", "ok")], summaries: new Map([[posting.id, posting]]), fetchedAt: NOW - 86_400_000 };

    const root = await mount(store, view);

    await vi.waitFor(() => expect(section(root)?.textContent).toContain("12 open positions, 4 weeks ago 7. The number is growing."));
  });

  it("says that the history is still too short", async () => {
    const store = openPositionStoreOn(memoryDocumentStore());
    await store.record([{ company: NORTHWIND, open: 5 }], "2026-12-12");
    const view: RadarView = { rows: [row], sources: [sourceLine("fakeboard", "ok")], summaries: new Map([[posting.id, posting]]), fetchedAt: NOW };

    const root = await mount(store, view);

    await vi.waitFor(() => expect(section(root)?.textContent).toContain("Not enough data yet"));
    expect(section(root)?.textContent).not.toMatch(/\d+ open position/);
  });

  it("shows the statement in German too", async () => {
    const store = openPositionStoreOn(memoryDocumentStore());
    for (const [day, open] of [["2026-11-14", 12], ["2026-11-28", 9], ["2026-12-12", 7]] as const) await store.record([{ company: NORTHWIND, open }], day);
    const view: RadarView = { rows: [row], sources: [sourceLine("fakeboard", "ok")], summaries: new Map([[posting.id, posting]]), fetchedAt: NOW };

    const root = await mount(store, view, de);

    await vi.waitFor(() => expect(section(root)?.textContent).toContain("7 offene Stellen, vor 4 Wochen 12. Die Zahl sinkt."));
  });

  it("records the counts of a live load and then shows them", async () => {
    const store = openPositionStoreOn(memoryDocumentStore());
    for (const [day, open] of [["2026-11-14", 1], ["2026-11-28", 1]] as const) await store.record([{ company: NORTHWIND, open }], day);
    const live = radarView([fakeBoard("fakeboard", "Fake Board")], { sources: [{ source: "fakeboard", label: "Fake Board", kind: "board", state: "ok", jobs: 1, requests: 1, pages: { cache: 0, unchanged: 0, loaded: 1, old: 0 }, bytes: 0, dropped: 0, errors: [], openPositions: [{ company: NORTHWIND, open: 1 }] }], jobs: [posting] });

    const root = await mount(store, live);

    await vi.waitFor(() => expect(section(root)?.textContent).toContain("1 open position, 4 weeks ago 1. The number is stable."));
    expect(await store.entries(NORTHWIND)).toEqual(entries(["2026-11-14", 1], ["2026-11-28", 1], ["2026-12-12", 1]));
  });

  it("says which company's history could not be read and still records the others", async () => {
    const documents = memoryDocumentStore();
    await documents.put(encodeURIComponent("name:globexlabs"), { nonsense: true });
    const store = openPositionStoreOn(documents);
    const source = { source: "fakeboard", label: "Fake Board", kind: "board" as const, state: "ok" as const, jobs: 1, requests: 1, pages: { cache: 0, unchanged: 0, loaded: 1, old: 0 }, bytes: 0, dropped: 0, errors: [], openPositions: [{ company: NORTHWIND, open: 1 }, { company: "name:globexlabs", open: 0 }] };
    const root = await mount(store, radarView([fakeBoard("fakeboard", "Fake Board")], { sources: [source], jobs: [posting] }));

    await vi.waitFor(() => expect(root.querySelector(".problem")?.textContent).toContain("name:globexlabs"));
    expect(root.querySelector(".problem")?.textContent).not.toContain(NORTHWIND);
    expect(await store.entries(NORTHWIND)).toEqual(entries(["2026-12-12", 1]));
  });

  it("records nothing from a snapshot", async () => {
    const store = openPositionStoreOn(memoryDocumentStore());
    const snapshot: RadarView = { ...liveView(), fetchedAt: NOW - 5 * 86_400_000 };
    const root = await mount(store, snapshot);

    await vi.waitFor(() => expect(section(root)?.textContent).toContain("Not enough data yet"));
    expect(await store.dataset()).toEqual({ schemaVersion: 1, companies: [] });
  });

  it("has no section without a history store", async () => {
    container = document.createElement("div");
    document.body.append(container);
    render(<App load={async () => ({ rows: [row], sources: [sourceLine("fakeboard", "ok")], summaries: new Map([[posting.id, posting]]) })} messages={en} storage={memoryStorage({ [VIEW_STORAGE_KEY]: JSON.stringify({ filters: { region: "" } }) })} markStore={memoryMarkStore()} now={() => NOW} />, container);
    await vi.waitFor(() => expect(container?.querySelectorAll("tbody tr").length).toBeGreaterThan(0));
    act(() => container?.querySelector<HTMLElement>("tbody tr")?.click());
    expect(container.querySelector(".detail")).not.toBeNull();
    expect(section(container)).toBeNull();
  });
});

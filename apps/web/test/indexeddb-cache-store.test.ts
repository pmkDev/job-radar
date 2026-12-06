import { runSources, type Transport } from "@job-radar/core";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { indexedDbCacheStore } from "../src/indexeddb-cache-store.js";
import { boardBody, fakeBoard } from "./support/fake-plugins.js";

const board = fakeBoard("fakeboard", "Fake Board");
const config = { fakeboard: { companies: [{ slug: "acme", name: "Acme Widgets" }] } };

function countingTransport() {
  const counter = { requests: 0 };
  const transport: Transport = async () => {
    counter.requests++;
    const text = boardBody([{ id: "a1", title: "Backend Engineer" }]);
    return { status: 200, text, headers: {}, bytes: text.length };
  };
  return { transport, counter };
}

describe("indexedDbCacheStore", () => {
  it("returns what was stored under a key and nothing for an unknown key", async () => {
    const store = indexedDbCacheStore("radar-test", new IDBFactory());
    await store.set("first", "one");
    await store.set("first", "two");

    expect(await store.get("first")).toBe("two");
    expect(await store.get("second")).toBeUndefined();
  });

  it("keeps entries for the next store on the same database, as after a reload of the page", async () => {
    const factory = new IDBFactory();
    await indexedDbCacheStore("radar-test", factory).set("kept", "value");

    expect(await indexedDbCacheStore("radar-test", factory).get("kept")).toBe("value");
    expect(await indexedDbCacheStore("other-database", factory).get("kept")).toBeUndefined();
  });

  it("removes the entries whose value is expired and keeps the others", async () => {
    const store = indexedDbCacheStore("radar-test", new IDBFactory());
    await store.set("old", "expired");
    await store.set("new", "current");
    await store.prune?.((value) => value === "expired");

    expect(await store.get("old")).toBeUndefined();
    expect(await store.get("new")).toBe("current");
  });

  it("lets a run answer the next run within the freshness window without a request", async () => {
    const factory = new IDBFactory();
    const { transport, counter } = countingTransport();
    await runSources([board], config, transport, { cache: { store: indexedDbCacheStore("radar-test", factory) } });
    const second = await runSources([board], config, transport, { cache: { store: indexedDbCacheStore("radar-test", factory) } });

    expect(counter.requests).toBe(1);
    expect(second.jobs.map(({ id }) => id)).toEqual(["fakeboard:a1"]);
    expect(second.sources[0]?.pages.cache).toBe(1);
  });

  it("opens the database again after an open failed, so that the next run has a cache again", async () => {
    const real = new IDBFactory();
    let failNext = true;
    const flaky = {
      open(name: string, version?: number) {
        if (failNext) {
          failNext = false;
          throw new DOMException("The database is blocked", "AbortError");
        }
        return real.open(name, version);
      },
    };
    const store = indexedDbCacheStore("radar-test", flaky);

    await expect(store.get("key")).rejects.toThrow("blocked");
    await store.set("key", "value");
    expect(await store.get("key")).toBe("value");
  });

  it("lets a run go on without a cache where the browser has no IndexedDB", async () => {
    const { transport, counter } = countingTransport();
    const result = await runSources([board], config, transport, { cache: { store: indexedDbCacheStore("radar-test", undefined) } });

    expect(counter.requests).toBe(1);
    expect(result.sources[0]).toMatchObject({ state: "ok", jobs: 1 });
  });
});

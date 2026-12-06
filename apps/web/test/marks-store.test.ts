import { JobRadarError } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { MARKS_STORAGE_KEY, localStorageMarkStore } from "../src/marks-store.js";
import { markOf, markPosting, NO_MARKS } from "../src/marks.js";
import { jobs } from "./support/job-rows.js";
import { memoryStorage } from "./support/memory-storage.js";

const marked = markPosting(NO_MARKS, jobs.backend, "applied", "2026-12-06");

describe("browser storage for marks", () => {
  it("starts without marks", async () => {
    await expect(localStorageMarkStore(memoryStorage()).load()).resolves.toEqual(NO_MARKS);
  });

  it("keeps marks across reloads", async () => {
    const storage = memoryStorage();
    await localStorageMarkStore(storage).save(marked);

    const reloaded = await localStorageMarkStore(storage).load();
    expect(markOf(reloaded, "1")).toMatchObject({ kind: "applied", appliedOn: "2026-12-06", posting: jobs.backend });
  });

  it("refuses to read what it cannot understand, so that it is never overwritten by accident", async () => {
    const storage = memoryStorage({ [MARKS_STORAGE_KEY]: JSON.stringify({ version: 2, marks: [] }) });

    await expect(localStorageMarkStore(storage).load()).rejects.toBeInstanceOf(JobRadarError);
  });

  it("fails to save where the browser has no storage or refuses it", async () => {
    const full = { getItem: () => null, setItem: () => { throw new DOMException("full", "QuotaExceededError"); } };

    await expect(localStorageMarkStore(undefined).load()).resolves.toEqual(NO_MARKS);
    await expect(localStorageMarkStore(undefined).save(marked)).rejects.toBeInstanceOf(JobRadarError);
    await expect(localStorageMarkStore(full).save(marked)).rejects.toBeInstanceOf(JobRadarError);
  });
});

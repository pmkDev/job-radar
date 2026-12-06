import { JobRadarError } from "@job-radar/core";
import { NO_MARKS, parseMarks, serializeMarks, type Marks } from "./marks.js";
import type { KeyValueStore } from "./view-settings.js";

/** Where marks are kept. Asynchronous, so that a store can sit behind a database. */
export interface MarkStore {
  /** The stored marks; none for a store that holds nothing. Rejects with a `JobRadarError` for data it cannot read. */
  load(): Promise<Marks>;
  /** Stores `marks` in place of the stored ones. Rejects with a `JobRadarError` when it cannot. */
  save(marks: Marks): Promise<void>;
}

export const MARKS_STORAGE_KEY = "job-radar.web.marks";

/** Marks in the browser's `localStorage`, which only this browser profile can read. Without storage (blocked, private mode) it holds no marks and cannot save. */
export function localStorageMarkStore(storage: KeyValueStore | undefined): MarkStore {
  return {
    async load() {
      let text: string | null;
      try {
        text = storage?.getItem(MARKS_STORAGE_KEY) ?? null;
      } catch (error) {
        throw new JobRadarError("INVALID_CONFIG", "Marks cannot be read: browser storage is blocked", { cause: error });
      }
      return text === null ? NO_MARKS : parseMarks(text);
    },
    async save(marks) {
      try {
        if (!storage) throw new Error("no browser storage");
        storage.setItem(MARKS_STORAGE_KEY, serializeMarks(marks));
      } catch (error) {
        throw new JobRadarError("INVALID_CONFIG", "Marks cannot be saved: browser storage is not available or full", { cause: error });
      }
    },
  };
}

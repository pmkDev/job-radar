/**
 * Node-only entry of the core (`@job-radar/core/node`). Everything Node-specific in the core goes
 * here, so that the main entry stays usable in browsers and never imports this file.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CacheStore } from "./cache.js";
import { fetchTransport, type FetchTransportOptions, type Transport } from "./transport.js";

/** The fetch transport for Node: revalidates with `If-*` headers, so sources can answer 304. */
export function nodeTransport(options: Omit<FetchTransportOptions, "revalidation"> = {}): Transport {
  return fetchTransport({ ...options, revalidation: "headers" });
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/**
 * A cache store with one file per key in `directory`, which it creates when needed. File names are
 * hashes of the keys. Writes go to a temporary file first, so a reader never sees half an entry.
 */
export function fileCacheStore(directory: string): CacheStore {
  const fileOf = (key: string) => join(directory, `${createHash("sha256").update(key).digest("hex")}.json`);
  return {
    async get(key) {
      try {
        return await readFile(fileOf(key), "utf8");
      } catch (error) {
        if (isMissingFile(error)) return undefined;
        throw error;
      }
    },
    async set(key, value) {
      await mkdir(directory, { recursive: true });
      const file = fileOf(key);
      const temporary = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
      try {
        await writeFile(temporary, value);
        await rename(temporary, file);
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
    },
  };
}

import { JobRadarError } from "./errors.js";

/**
 * Where an app keeps documents (plain JSON values) by text id: the shape shared by the profile and the later
 * stores of labels, applications and telemetry. A store holds data as it was written and does not judge it; the
 * module that owns a kind of document parses what it reads. Implementations: memory (`memoryDocumentStore`),
 * IndexedDB in the web app, and later possibly a backend. Methods reject with a `JobRadarError` when the store
 * cannot be read or written.
 */
export interface DocumentStore {
  /** The document stored under `id`; undefined when there is none. */
  get(id: string): Promise<unknown>;
  /** Stores `document` in place of any earlier one under `id`. The document must be JSON-like (no functions, no cycles) and not undefined. */
  put(id: string, document: unknown): Promise<void>;
  /**
   * Replaces the document under `id` with what `change` returns for it (undefined as `current` when there is none),
   * as one step that no other write to the same store can interleave with, also from another tab. `change` must be
   * synchronous and without side effects; where it throws, nothing is written and the update rejects with that error.
   * Its result must be JSON-like and not undefined. Resolves with the document as stored.
   */
  update(id: string, change: (current: unknown) => unknown): Promise<unknown>;
  /** Removes the document under `id`; does nothing when there is none. */
  remove(id: string): Promise<void>;
  /** The ids of all stored documents, in ascending order. */
  ids(): Promise<string[]>;
}

/** A document store in memory, for tests and for runs without a database. Stores copies, so later changes to a document do not reach it. */
export function memoryDocumentStore(): DocumentStore {
  const documents = new Map<string, unknown>();
  return {
    async get(id) {
      const document = documents.get(id);
      return document === undefined ? undefined : structuredClone(document);
    },
    async put(id, document) {
      if (document === undefined) throw new JobRadarError("INVALID_CONFIG", "A document store cannot hold undefined; remove the document instead");
      documents.set(id, structuredClone(document));
    },
    async update(id, change) {
      const current = documents.get(id);
      const next = change(current === undefined ? undefined : structuredClone(current));
      if (next === undefined) throw new JobRadarError("INVALID_CONFIG", "A document store cannot hold undefined; remove the document instead");
      documents.set(id, structuredClone(next));
      return structuredClone(next);
    },
    async remove(id) {
      documents.delete(id);
    },
    async ids() {
      return [...documents.keys()].sort();
    },
  };
}

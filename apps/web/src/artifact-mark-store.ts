import { JobRadarError } from "@job-radar/core";
import type { ArtifactDb, DbCollectionReference } from "./artifact-api.js";
import type { MarkStore } from "./marks-store.js";
import { parseMarks, type Mark, type Marks } from "./marks.js";

/** Marks read per query; the store answers at most 1000 documents at a time. */
const PAGE_SIZE = 500;
/** The longest document id the store takes is 200 bytes; a longer one is shortened and made unique by a hash. */
const MAX_ID_LENGTH = 200;
/** Characters a document id may hold as they are; `+` starts an escape, so it is escaped too. */
const PLAIN = /[A-Za-z0-9_\-.~:@]/;

/** FNV-1a, 32 bits, as hex: enough to tell apart the few ids that need shortening. */
function hash(text: string): string {
  let value = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) value = Math.imul(value ^ byte, 0x01000193) >>> 0;
  return value.toString(16).padStart(8, "0");
}

/** A document id for the posting `id`: plain characters stay, every other byte becomes `+` and two hex digits, so that two posting ids never share one. */
export function markDocumentId(id: string): string {
  let encoded = "";
  for (const character of id) {
    encoded += PLAIN.test(character) ? character : [...new TextEncoder().encode(character)].map((byte) => `+${byte.toString(16).padStart(2, "0")}`).join("");
  }
  if (encoded === "" || encoded === "." || encoded === "..") encoded = `+${encoded}`;
  return encoded.length <= MAX_ID_LENGTH ? encoded : `${encoded.slice(0, MAX_ID_LENGTH - 10)}+h${hash(id)}`;
}

function storeError(action: "read" | "saved", error: unknown): JobRadarError {
  const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : String(error);
  return new JobRadarError("NETWORK", `Marks cannot be ${action} in the artifact's storage (${code})`, { cause: error });
}

/** Every document of the collection, in pages ordered by the posting id. */
async function allBodies(marks: DbCollectionReference): Promise<unknown[]> {
  const bodies: unknown[] = [];
  let after: string | undefined;
  for (;;) {
    const query = after === undefined ? marks.orderBy("id") : marks.where("id", ">", after).orderBy("id");
    const page = (await query.limit(PAGE_SIZE).get()).docs.filter(({ exists }) => exists).map((doc) => doc.data());
    bodies.push(...page);
    const last = page.at(-1);
    const lastId = typeof last === "object" && last !== null && "id" in last ? last.id : undefined;
    if (page.length < PAGE_SIZE || typeof lastId !== "string") return bodies;
    after = lastId;
  }
}

/**
 * Marks in the artifact's own database, one document per mark, in the viewer's private subtree
 * (`data/users/<viewer id>/job-radar/marks`), which no other viewer of the artifact, its owner included, can read.
 * A save writes only the marks that changed and deletes the removed ones, one write at a time. Only marks are written
 * here, never API keys.
 */
export function artifactMarkStore(db: ArtifactDb, viewerId: string): MarkStore {
  const marks = db.collection(`data/users/${viewerId}/job-radar/marks`);
  /** The stored body of each document as JSON, as last read or written. */
  let stored = new Map<string, string>();
  return {
    async load() {
      let bodies: unknown[];
      try {
        bodies = await allBodies(marks);
      } catch (error) {
        throw storeError("read", error);
      }
      const loaded = parseMarks(JSON.stringify({ version: 1, marks: bodies }));
      stored = new Map(loaded.marks.map((mark) => [markDocumentId(mark.id), JSON.stringify(mark)]));
      return loaded;
    },
    async save(next: Marks) {
      const wanted = new Map<string, Mark>(next.marks.map((mark) => [markDocumentId(mark.id), mark]));
      try {
        for (const [documentId, mark] of wanted) {
          const body = JSON.stringify(mark);
          if (stored.get(documentId) === body) continue;
          await marks.doc(documentId).set({ ...mark });
          stored.set(documentId, body);
        }
        for (const documentId of [...stored.keys()].filter((id) => !wanted.has(id))) {
          await marks.doc(documentId).delete();
          stored.delete(documentId);
        }
      } catch (error) {
        throw storeError("saved", error);
      }
    },
  };
}

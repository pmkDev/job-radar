import { JobRadarError, type BrowserModelPin } from "@job-radar/core";

/** What the page sends to the embedding worker. The model files travel once, as transferred buffers, so that the page keeps no copy. */
export type EmbeddingWorkerRequest =
  | { type: "init"; files: Record<string, Uint8Array>; pin: BrowserModelPin }
  | { type: "embed"; id: number; texts: string[] };

/** What the embedding worker answers. */
export type EmbeddingWorkerResponse =
  | { type: "ready" }
  | { type: "vectors"; id: number; vectors: number[][] }
  /** A failure of the start (no `id`) or of one embed request. */
  | { type: "failed"; id?: number; message: string };

/** The worker's side of the line: what a dedicated worker's global scope offers. */
export interface EmbeddingWorkerScope {
  postMessage(message: EmbeddingWorkerResponse): void;
  addEventListener(type: "message", listener: (event: { data: EmbeddingWorkerRequest }) => void): void;
}

/** Makes texts into vectors; created from the model files once. */
export type EmbedTexts = (texts: readonly string[]) => Promise<number[][]>;

/** Turns the model files of the given pin into the function that embeds texts. The real one runs transformers.js; tests give a fake model. */
export type CreateEmbedTexts = (files: ReadonlyMap<string, Uint8Array>, pin: BrowserModelPin) => Promise<EmbedTexts>;

/**
 * Finds the pinned file the runtime asks for by address. The runtime names a revision in the address (some of its requests
 * name "main"); whatever it names, the answer is the file of the pin the worker was given, and an address outside the
 * pin's repository or a path that is not among the files finds nothing.
 */
export function pinnedFileFor(address: string, pin: BrowserModelPin, files: ReadonlyMap<string, Uint8Array>): Uint8Array | undefined {
  const prefix = `${pin.host}/${pin.id}/resolve/`;
  if (!address.startsWith(prefix)) return undefined;
  return files.get(address.slice(prefix.length).split("/").slice(1).join("/"));
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * The embedding worker's behaviour: waits for the model files, makes the model from them, then answers embed requests
 * one at a time. A failure comes back as a message, because an error thrown in a worker would reach the page only as an
 * event without a reason.
 */
export function serveEmbedding(scope: EmbeddingWorkerScope, createEmbedTexts: CreateEmbedTexts): void {
  let embedTexts: Promise<EmbedTexts> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  scope.addEventListener("message", ({ data }) => {
    if (data.type === "init") {
      embedTexts = createEmbedTexts(new Map(Object.entries(data.files)), data.pin);
      embedTexts.then(
        () => scope.postMessage({ type: "ready" }),
        (error: unknown) => scope.postMessage({ type: "failed", message: messageOf(error) }),
      );
      return;
    }
    const { id, texts } = data;
    queue = queue.then(async () => {
      try {
        if (!embedTexts) throw new JobRadarError("INVALID_CONFIG", "The embedding worker has no model yet");
        scope.postMessage({ type: "vectors", id, vectors: await (await embedTexts)(texts) });
      } catch (error) {
        scope.postMessage({ type: "failed", id, message: messageOf(error) });
      }
    });
  });
}

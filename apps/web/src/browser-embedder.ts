import { BROWSER_MODEL, JobRadarError, type BrowserModelPin, type Embedder } from "@job-radar/core";
import type { BrowserModelFiles, DownloadProgress } from "./browser-model-download.js";
import type { EmbeddingWorkerRequest, EmbeddingWorkerResponse } from "./browser-embedding-protocol.js";

/** The model, started: embeds texts, which is where the weights are used. */
export interface EmbeddingRuntime {
  embed(texts: readonly string[]): Promise<number[][]>;
  /** Calls the listener once when the runtime stops for good after it was started (a crashed worker); the model then shows a failure. */
  onStop?(listener: (error: JobRadarError) => void): void;
}

/** Starts the runtime from the verified model files. */
export type RuntimeFactory = (files: BrowserModelFiles, pin: BrowserModelPin) => Promise<EmbeddingRuntime>;

export type BrowserModelState =
  | { status: "idle" }
  | ({ status: "downloading" } & DownloadProgress)
  | { status: "starting" }
  | { status: "ready" }
  | { status: "failed"; error: JobRadarError };

/** The model in the page: loads once (download, check, start), tells its state, and embeds. */
export interface BrowserModel {
  state(): BrowserModelState;
  /** Calls the listener at every change of the state; returns the function that stops it. */
  subscribe(listener: () => void): () => void;
  /** Downloads the weights once and starts the model. Joins a load that is running, does nothing when ready and tries again after a failure. */
  load(): Promise<void>;
  /**
   * The embedder of the dense stage. It never starts the download: while the model is idle (the user has not started it)
   * `embed` fails with INVALID_CONFIG. While the user's download or start is running it waits for it. A failed load fails
   * every embed with the same error, never a switch to another provider; "Try again" in the settings loads again.
   */
  embedder(): Embedder;
}

export interface BrowserModelOptions {
  download: (onProgress: (progress: DownloadProgress) => void) => Promise<BrowserModelFiles>;
  createRuntime: RuntimeFactory;
  pin?: BrowserModelPin;
}

/**
 * E5 models are trained with a prefix that says what a text is. The embedder interface does not tell a query from a
 * posting, and the authors name "query: " for symmetric comparisons, so every text gets it.
 */
const E5_PREFIX = "query: ";

function asJobRadarError(error: unknown, fallback: string): JobRadarError {
  if (error instanceof JobRadarError) return error;
  return new JobRadarError("UNSUPPORTED_CAPABILITY", `${fallback}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
}

export function browserModel({ download, createRuntime, pin = BROWSER_MODEL }: BrowserModelOptions): BrowserModel {
  let state: BrowserModelState = { status: "idle" };
  let runtime: EmbeddingRuntime | undefined;
  let loading: Promise<void> | undefined;
  const listeners = new Set<() => void>();
  const setState = (next: BrowserModelState) => {
    state = next;
    for (const listener of [...listeners]) listener();
  };

  const start = async (): Promise<void> => {
    try {
      setState({ status: "downloading", loadedBytes: 0, totalBytes: 0 });
      const files = await download((progress) => setState({ status: "downloading", ...progress }));
      setState({ status: "starting" });
      const started = await createRuntime(files, pin).catch((error: unknown) => {
        throw asJobRadarError(error, "This browser could not start the embedding model");
      });
      runtime = started;
      started.onStop?.((error) => {
        if (runtime !== started) return;
        runtime = undefined;
        setState({ status: "failed", error });
      });
      setState({ status: "ready" });
    } catch (error) {
      const failure = asJobRadarError(error, "The browser model could not be loaded");
      setState({ status: "failed", error: failure });
      throw failure;
    }
  };

  const load = (): Promise<void> => {
    if (state.status === "ready") return Promise.resolve();
    if (loading) return loading;
    // Built in a local variable: a failure of `start` before its first await still settles this promise, and `loading` is
    // cleared only after it was assigned, so "Try again" starts a new load instead of getting the old rejection.
    const attempt = start().finally(() => {
      if (loading === attempt) loading = undefined;
    });
    loading = attempt;
    return attempt;
  };

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    load,
    embedder: () => ({
      model: `browser/${pin.id}@${pin.revision.slice(0, 12)}`,
      async embed(texts) {
        if (state.status === "idle") {
          throw new JobRadarError("INVALID_CONFIG", "The browser model is not downloaded; start the download under Settings > AI tasks");
        }
        if (state.status === "failed") throw state.error;
        await load();
        if (!runtime) throw new JobRadarError("INVALID_CONFIG", "The browser model is not loaded");
        return runtime.embed(texts.map((text) => `${E5_PREFIX}${text}`));
      },
    }),
  };
}

/** What the page needs of a worker: `Worker` and the fake one of the tests both offer it. */
export interface EmbeddingWorkerHandle {
  postMessage(message: EmbeddingWorkerRequest, transfer?: Transferable[]): void;
  addEventListener(type: "message", listener: (event: { data: EmbeddingWorkerResponse }) => void): void;
  addEventListener(type: "error", listener: (event: { message?: string }) => void): void;
  terminate(): void;
}

/**
 * The runtime in a worker, so that tokenizing and running the model never block the page. The page hands the verified
 * files to the worker once and then sends texts and gets vectors back, one request at a time, matched by id.
 */
export function workerRuntime(createWorker: () => EmbeddingWorkerHandle): RuntimeFactory {
  return (files, pin) =>
    new Promise<EmbeddingRuntime>((resolve, reject) => {
      const worker = createWorker();
      const pending = new Map<number, { resolve: (vectors: number[][]) => void; reject: (error: unknown) => void }>();
      let nextId = 0;
      let started = false;
      let stopped: JobRadarError | undefined;
      const stopListeners: ((error: JobRadarError) => void)[] = [];
      const failAll = (error: JobRadarError) => {
        for (const entry of pending.values()) entry.reject(error);
        pending.clear();
      };
      worker.addEventListener("message", ({ data }) => {
        if (data.type === "ready") {
          started = true;
          resolve({
            onStop: (listener) => void stopListeners.push(listener),
            embed: (texts) =>
              new Promise((done, fail) => {
                if (stopped) return fail(stopped);
                const id = nextId++;
                pending.set(id, { resolve: done, reject: fail });
                worker.postMessage({ type: "embed", id, texts: [...texts] });
              }),
          });
        } else if (data.type === "vectors") {
          pending.get(data.id)?.resolve(data.vectors);
          pending.delete(data.id);
        } else if (data.id === undefined) {
          worker.terminate();
          reject(new JobRadarError("UNSUPPORTED_CAPABILITY", `The embedding model could not be started: ${data.message}`));
        } else {
          pending.get(data.id)?.reject(new JobRadarError("UNEXPECTED_RESPONSE", `The embedding model failed: ${data.message}`));
          pending.delete(data.id);
        }
      });
      worker.addEventListener("error", ({ message }) => {
        const error = new JobRadarError("UNSUPPORTED_CAPABILITY", `The embedding worker stopped${message ? `: ${message}` : ""}`);
        worker.terminate();
        if (started) {
          stopped = error;
          failAll(error);
          for (const listener of stopListeners) listener(error);
        } else reject(error);
      });
      // Only a view that owns its whole ArrayBuffer is handed over; any other (a slice of a larger buffer, shared memory) is copied first.
      const transferred: Record<string, Uint8Array> = {};
      const buffers: ArrayBuffer[] = [];
      for (const [path, bytes] of files) {
        const own = bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : new Uint8Array(bytes);
        transferred[path] = own;
        buffers.push(own.buffer as ArrayBuffer);
      }
      worker.postMessage({ type: "init", files: transferred, pin }, buffers);
    });
}

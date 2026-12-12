import { browserModel, workerRuntime, type BrowserModel } from "./browser-embedder.js";
import { cacheStorageModelFiles, downloadBrowserModel, type ModelFileStore } from "./browser-model-download.js";

/**
 * The browser model of the page: the weights come from the pinned address through `fetch` and stay in the browser's Cache
 * API; the runtime runs in a worker made from the app's own files. Nothing is loaded here: the worker and its code (the
 * runtime is the larger part of the build) are fetched when the model is loaded for the first time.
 */
export function pageBrowserModel(): BrowserModel {
  // The Cache API exists in secure contexts only; without it the weights are downloaded again at each visit.
  const store: ModelFileStore = typeof caches === "undefined" ? { get: async () => undefined, put: async () => {}, retain: async () => {} } : cacheStorageModelFiles(caches);
  return browserModel({
    download: (onProgress) => downloadBrowserModel({ fetch: (input, init) => fetch(input, init), store, onProgress }),
    createRuntime: workerRuntime(() => new Worker(new URL("./browser-embedding.worker.ts", import.meta.url), { type: "module" })),
  });
}

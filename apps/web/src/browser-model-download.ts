import { BROWSER_MODEL, browserModelFileUrl, isBrowserModelPinned, JobRadarError, type BrowserModelFile, type BrowserModelPin } from "@job-radar/core";

/** The model's files by their path in the repository, as the runtime reads them. */
export type BrowserModelFiles = Map<string, Uint8Array>;

/** How far the download is, in bytes of the pinned files. A file that was kept from an earlier visit counts as done at once. */
export interface DownloadProgress {
  loadedBytes: number;
  totalBytes: number;
}

/** Where downloaded files are kept in the browser, by the address they came from, so that they are downloaded once. */
export interface ModelFileStore {
  get(address: string): Promise<Uint8Array | undefined>;
  put(address: string, bytes: Uint8Array): Promise<void>;
  /** Drops every file whose address is not in the list (files of an earlier revision). Called after a failed download too. */
  retain(addresses: readonly string[]): Promise<void>;
}

export interface DownloadOptions {
  /** The browser's `fetch`; tests give a fake one. */
  fetch: typeof fetch;
  store: ModelFileStore;
  onProgress?: (progress: DownloadProgress) => void;
  signal?: AbortSignal;
  pin?: BrowserModelPin;
}

/** The SHA-256 of the bytes as 64 lowercase hex digits. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function matchesPin(bytes: Uint8Array, file: BrowserModelFile): Promise<boolean> {
  return bytes.byteLength === file.bytes && (await sha256Hex(bytes)) === file.sha256;
}

/**
 * Reads a response body to the end into one buffer of the pinned size, reporting the bytes as they arrive. Stops with
 * `UNEXPECTED_RESPONSE` as soon as more than `limit` bytes come, and cancels the rest of the download. The result is
 * shorter than `limit` when the body was; the caller's check against the pin then fails.
 */
async function readBody(response: Response, limit: number, onChunk: (bytes: number) => void, name: string): Promise<Uint8Array> {
  const buffer = new Uint8Array(limit);
  let size = 0;
  const take = (chunk: Uint8Array) => {
    if (size + chunk.byteLength > limit) throw new JobRadarError("UNEXPECTED_RESPONSE", `${name} is larger than the pinned ${limit} bytes, so it is not the pinned file`);
    buffer.set(chunk, size);
    size += chunk.byteLength;
    onChunk(chunk.byteLength);
  };
  if (response.body) {
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        take(value);
      }
    } catch (error) {
      await reader.cancel().catch(() => undefined);
      throw error;
    } finally {
      reader.releaseLock();
    }
  } else {
    take(new Uint8Array(await response.arrayBuffer()));
  }
  return size === limit ? buffer : buffer.slice(0, size);
}

/**
 * Downloads the files of the pinned model, or takes them from the store where an earlier visit kept them. Every file is
 * checked against its pinned size and SHA-256, the stored ones too; a file that does not match is never used or kept.
 * The files come from the pinned revision only, so what the page runs is what was pinned.
 *
 * Fails with `INVALID_CONFIG` while the build has no pin yet, with `NETWORK` when a file cannot be fetched and with
 * `UNEXPECTED_RESPONSE` when a file is not the pinned one. It never falls back to another model or provider.
 */
export async function downloadBrowserModel({ fetch: fetchFile, store, onProgress, signal, pin = BROWSER_MODEL }: DownloadOptions): Promise<BrowserModelFiles> {
  if (!isBrowserModelPinned(pin)) {
    throw new JobRadarError("INVALID_CONFIG", `The weights of the browser model ${pin.id} are not pinned in this build yet, so they are not downloaded`);
  }
  const totalBytes = pin.files.reduce((sum, file) => sum + file.bytes, 0);
  let loadedBytes = 0;
  const report = () => onProgress?.({ loadedBytes, totalBytes });
  report();
  const files: BrowserModelFiles = new Map();
  try {
    for (const file of pin.files) {
      const address = browserModelFileUrl(file, pin);
      const kept = await store.get(address).catch(() => undefined);
      if (kept && (await matchesPin(kept, file))) {
        files.set(file.path, kept);
        loadedBytes += file.bytes;
        report();
        continue;
      }
      let response: Response;
      try {
        response = await fetchFile(address, { signal: signal ?? null, credentials: "omit", referrerPolicy: "no-referrer" });
      } catch (cause) {
        if (signal?.aborted) throw cause;
        throw new JobRadarError("NETWORK", `${file.path} of the browser model could not be downloaded from ${new URL(address).host}; check your connection`, { cause });
      }
      if (!response.ok) throw new JobRadarError("NETWORK", `${file.path} of the browser model could not be downloaded from ${new URL(address).host} (HTTP ${response.status})`);
      const before = loadedBytes;
      let bytes: Uint8Array;
      try {
        bytes = await readBody(
          response,
          file.bytes,
          (count) => {
            loadedBytes += count;
            report();
          },
          file.path,
        );
      } catch (cause) {
        if (cause instanceof JobRadarError || signal?.aborted) throw cause;
        throw new JobRadarError("NETWORK", `The download of ${file.path} of the browser model was interrupted`, { cause });
      }
      if (!(await matchesPin(bytes, file))) {
        throw new JobRadarError("UNEXPECTED_RESPONSE", `${file.path} of the browser model does not match the pinned file (size or SHA-256), so it is not used`);
      }
      loadedBytes = before + file.bytes;
      report();
      await store.put(address, bytes).catch(() => undefined);
      files.set(file.path, bytes);
    }
  } finally {
    // Also after a failure: files of an earlier revision are of no use to this build; the files of this pin that came in stay.
    await store.retain(pin.files.map((file) => browserModelFileUrl(file, pin))).catch(() => undefined);
  }
  return files;
}

/** The Cache API of the browser as the store of the model files; a store that fails is skipped, so the model is then downloaded again each visit. */
export function cacheStorageModelFiles(caches: CacheStorage, name = "job-radar-browser-model"): ModelFileStore {
  return {
    async get(address) {
      const response = await (await caches.open(name)).match(address);
      return response ? new Uint8Array(await response.arrayBuffer()) : undefined;
    },
    async put(address, bytes) {
      await (await caches.open(name)).put(address, new Response(bytes as BodyInit));
    },
    async retain(addresses) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) if (!addresses.includes(request.url)) await cache.delete(request);
    },
  };
}

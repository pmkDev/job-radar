import { JobRadarError, browserModelFileUrl, type BrowserModelPin } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { downloadBrowserModel, sha256Hex, type DownloadProgress, type ModelFileStore } from "../src/browser-model-download.js";

/** Invented weights; the real ones are never downloaded in tests. */
const encode = (text: string) => new TextEncoder().encode(text);
const FILES = { "config.json": encode('{"invented":true}'), "onnx/model.onnx": encode("invented weights ".repeat(40)) };

async function pinFor(files: Record<string, Uint8Array>): Promise<BrowserModelPin> {
  return {
    id: "Invented/model",
    host: "https://models.example.invalid",
    redirectHosts: [],
    revision: "0123456789abcdef0123456789abcdef01234567",
    files: await Promise.all(Object.entries(files).map(async ([path, bytes]) => ({ path, bytes: bytes.byteLength, sha256: await sha256Hex(bytes) }))),
  };
}

function memoryStore(initial: Record<string, Uint8Array> = {}): ModelFileStore & { entries: Map<string, Uint8Array> } {
  const entries = new Map(Object.entries(initial));
  return {
    entries,
    get: async (address) => entries.get(address),
    put: async (address, bytes) => void entries.set(address, bytes),
    retain: async (addresses) => {
      for (const address of [...entries.keys()]) if (!addresses.includes(address)) entries.delete(address);
    },
  };
}

/** A fetch that serves the invented files by address and records what it was asked. */
function fakeFetch(served: Record<string, Uint8Array | number>, asked: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const address = String(input);
    asked.push(address);
    const body = served[address];
    if (body === undefined) throw new TypeError("network down");
    if (typeof body === "number") return new Response("nope", { status: body });
    // Two chunks, so that progress is reported on the way.
    const middle = Math.floor(body.byteLength / 2);
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(body.slice(0, middle));
          controller.enqueue(body.slice(middle));
          controller.close();
        },
      }),
    );
  }) as typeof fetch;
}

const servedBy = (pin: BrowserModelPin, files: Record<string, Uint8Array>) => Object.fromEntries(pin.files.map((file) => [browserModelFileUrl(file, pin), files[file.path] as Uint8Array]));

describe("downloadBrowserModel", () => {
  it("downloads every pinned file from the pinned revision, reports progress up to the total and keeps the files", async () => {
    const pin = await pinFor(FILES);
    const asked: string[] = [];
    const store = memoryStore();
    const progress: DownloadProgress[] = [];
    const files = await downloadBrowserModel({ fetch: fakeFetch(servedBy(pin, FILES), asked), store, pin, onProgress: (entry) => progress.push(entry) });

    expect([...files.keys()].sort()).toEqual(["config.json", "onnx/model.onnx"]);
    expect(files.get("config.json")).toEqual(FILES["config.json"]);
    expect(asked).toEqual(pin.files.map((file) => `https://models.example.invalid/Invented/model/resolve/${pin.revision}/${file.path}`));
    const total = pin.files.reduce((sum, file) => sum + file.bytes, 0);
    expect(progress[0]).toEqual({ loadedBytes: 0, totalBytes: total });
    expect(progress.at(-1)).toEqual({ loadedBytes: total, totalBytes: total });
    expect(progress.every((entry, index) => index === 0 || entry.loadedBytes >= (progress[index - 1] as DownloadProgress).loadedBytes)).toBe(true);
    expect(progress.length).toBeGreaterThan(pin.files.length);
    expect(store.entries.size).toBe(2);
  });

  it("downloads once: a later visit takes the kept files and asks nothing", async () => {
    const pin = await pinFor(FILES);
    const store = memoryStore();
    await downloadBrowserModel({ fetch: fakeFetch(servedBy(pin, FILES)), store, pin });
    const asked: string[] = [];
    const progress: DownloadProgress[] = [];
    const files = await downloadBrowserModel({ fetch: fakeFetch({}, asked), store, pin, onProgress: (entry) => progress.push(entry) });
    expect(asked).toEqual([]);
    expect(files.size).toBe(2);
    expect(progress.at(-1)?.loadedBytes).toBe(progress.at(-1)?.totalBytes);
  });

  it("downloads a kept file again when it no longer matches the pin, and drops files of another revision", async () => {
    const pin = await pinFor(FILES);
    const [first] = pin.files;
    const store = memoryStore({ [browserModelFileUrl(first as BrowserModelPin["files"][number], pin)]: encode("damaged"), "https://models.example.invalid/Invented/model/resolve/old/config.json": encode("old") });
    const asked: string[] = [];
    await downloadBrowserModel({ fetch: fakeFetch(servedBy(pin, FILES), asked), store, pin });
    expect(asked).toContain(browserModelFileUrl(first as BrowserModelPin["files"][number], pin));
    expect([...store.entries.keys()].sort()).toEqual(pin.files.map((file) => browserModelFileUrl(file, pin)).sort());
  });

  it("drops files of another revision also when a download fails, and keeps the files of this pin that came in", async () => {
    const pin = await pinFor(FILES);
    const [first, second] = pin.files as [BrowserModelPin["files"][number], BrowserModelPin["files"][number]];
    const old = "https://models.example.invalid/Invented/model/resolve/old/config.json";
    const served = servedBy(pin, FILES);
    delete served[browserModelFileUrl(second, pin)];
    const store = memoryStore({ [old]: encode("old") });
    await expect(downloadBrowserModel({ fetch: fakeFetch(served), store, pin })).rejects.toMatchObject({ code: "NETWORK" });
    expect([...store.entries.keys()]).toEqual([browserModelFileUrl(first, pin)]);
  });

  it("fails with a NETWORK error that names the host when the connection fails or the host answers with an error", async () => {
    const pin = await pinFor(FILES);
    const offline = downloadBrowserModel({ fetch: fakeFetch({}), store: memoryStore(), pin });
    await expect(offline).rejects.toMatchObject({ code: "NETWORK", message: expect.stringContaining("models.example.invalid") });
    const missing = downloadBrowserModel({ fetch: fakeFetch(Object.fromEntries(pin.files.map((file) => [browserModelFileUrl(file, pin), 404]))), store: memoryStore(), pin });
    await expect(missing).rejects.toMatchObject({ code: "NETWORK", message: expect.stringContaining("HTTP 404") });
  });

  it("refuses a file that is not the pinned one, whether it differs, is longer or is cut short, and keeps nothing of it", async () => {
    const pin = await pinFor(FILES);
    const store = memoryStore();
    for (const wrong of [encode('{"invented":false}'), encode('{"invented":true} and more'), encode('{"invented"')]) {
      const served = servedBy(pin, { ...FILES, "config.json": wrong });
      const failing = downloadBrowserModel({ fetch: fakeFetch(served), store, pin });
      await expect(failing).rejects.toBeInstanceOf(JobRadarError);
      await expect(failing).rejects.toMatchObject({ code: "UNEXPECTED_RESPONSE" });
    }
    expect(store.entries.size).toBe(0);
  });

  it("refuses to download while the build has no pin, and asks nothing", async () => {
    const asked: string[] = [];
    const unpinned = { ...(await pinFor(FILES)), revision: "0".repeat(40) };
    await expect(downloadBrowserModel({ fetch: fakeFetch({}, asked), store: memoryStore(), pin: unpinned })).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    expect(asked).toEqual([]);
  });

  it("goes on with a download when the store fails", async () => {
    const pin = await pinFor(FILES);
    const broken: ModelFileStore = { get: async () => Promise.reject(new Error("quota")), put: async () => Promise.reject(new Error("quota")), retain: async () => Promise.reject(new Error("quota")) };
    const files = await downloadBrowserModel({ fetch: fakeFetch(servedBy(pin, FILES)), store: broken, pin });
    expect(files.size).toBe(2);
  });
});

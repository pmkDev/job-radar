import { BROWSER_MODEL, JobRadarError, browserModelFileUrl, rankJobs, memoryVectorStore, type BrowserModelPin, type ProfileMaster, type ProfileVariant, type RankableJob } from "@job-radar/core";
import { describe, expect, it } from "vitest";
import { browserModel, workerRuntime, type BrowserModelState, type EmbeddingRuntime, type EmbeddingWorkerHandle } from "../src/browser-embedder.js";
import { pinnedFileFor, serveEmbedding, type CreateEmbedTexts, type EmbeddingWorkerRequest, type EmbeddingWorkerResponse } from "../src/browser-embedding-protocol.js";
import type { BrowserModelFiles } from "../src/browser-model-download.js";

/** Invented model: counts words of a small vocabulary. No weights are involved. */
const VOCABULARY = ["backend", "engineer", "cook", "soup"];
const vectorOf = (text: string): number[] => {
  const words = text.toLowerCase().split(/[^a-z]+/);
  return VOCABULARY.map((word) => words.filter((candidate) => candidate === word).length);
};

/** An invented pin that is not the build's default. */
const PIN: BrowserModelPin = {
  id: "Invented/other-model",
  host: "https://models.example.invalid",
  redirectHosts: [],
  revision: "fedcba9876543210fedcba9876543210fedcba98",
  files: [{ path: "config.json", bytes: 2, sha256: "1".repeat(64) }],
};

const FILES: BrowserModelFiles = new Map([["config.json", new TextEncoder().encode("{}")]]);

/** A worker that runs `serveEmbedding` in the same thread, with messages delivered asynchronously like a real worker's. */
function fakeWorker(createEmbedTexts: CreateEmbedTexts): EmbeddingWorkerHandle & { received: EmbeddingWorkerRequest[]; terminated: boolean } {
  const toPage: ((event: { data: EmbeddingWorkerResponse }) => void)[] = [];
  const toWorker: ((event: { data: EmbeddingWorkerRequest }) => void)[] = [];
  const worker: EmbeddingWorkerHandle & { received: EmbeddingWorkerRequest[]; terminated: boolean } = {
    received: [],
    terminated: false,
    postMessage(message: EmbeddingWorkerRequest) {
      worker.received.push(message);
      queueMicrotask(() => toWorker.forEach((listener) => listener({ data: message })));
    },
    addEventListener(type: "message" | "error", listener: unknown) {
      if (type === "message") toPage.push(listener as (event: { data: EmbeddingWorkerResponse }) => void);
    },
    terminate() {
      worker.terminated = true;
    },
  };
  serveEmbedding(
    {
      postMessage: (message) => queueMicrotask(() => toPage.forEach((listener) => listener({ data: message }))),
      addEventListener: (_type, listener) => void toWorker.push(listener),
    },
    createEmbedTexts,
  );
  return worker;
}

const fakeModel: CreateEmbedTexts = async () => async (texts) => texts.map(vectorOf);

describe("the embedding worker protocol", () => {
  it("embeds texts through the model made from the files, matching answers to requests", async () => {
    const seenFiles: string[] = [];
    const worker = fakeWorker(async (files) => {
      seenFiles.push(...files.keys());
      return async (texts) => texts.map(vectorOf);
    });
    const runtime = await workerRuntime(() => worker)(FILES, PIN);
    expect(seenFiles).toEqual(["config.json"]);
    const [first, second] = await Promise.all([runtime.embed(["Backend Engineer"]), runtime.embed(["cook soup soup", "engineer"])]);
    expect(first).toEqual([[1, 1, 0, 0]]);
    expect(second).toEqual([[0, 0, 1, 2], [0, 1, 0, 0]]);
  });

  it("fails the start with the reason when the model cannot be made, and stops the worker", async () => {
    const worker = fakeWorker(async () => {
      throw new Error("WebAssembly is not available");
    });
    await expect(workerRuntime(() => worker)(FILES, PIN)).rejects.toMatchObject({ code: "UNSUPPORTED_CAPABILITY", message: expect.stringContaining("WebAssembly is not available") });
    expect(worker.terminated).toBe(true);
  });

  it("fails one request with the reason and goes on with the next", async () => {
    let calls = 0;
    const worker = fakeWorker(async () => async (texts) => {
      if (++calls === 1) throw new Error("out of memory");
      return texts.map(vectorOf);
    });
    const runtime = await workerRuntime(() => worker)(FILES, PIN);
    await expect(runtime.embed(["a"])).rejects.toMatchObject({ message: expect.stringContaining("out of memory") });
    await expect(runtime.embed(["cook"])).resolves.toEqual([[0, 0, 1, 0]]);
  });
});

/** A model whose download and start the test controls. */
function controlled(options: { fail?: "download" | "start"; runtime?: EmbeddingRuntime } = {}) {
  let downloads = 0;
  const texts: string[][] = [];
  const model = browserModel({
    download: async (onProgress) => {
      downloads++;
      onProgress({ loadedBytes: 10, totalBytes: 100 });
      if (options.fail === "download") throw new JobRadarError("NETWORK", "huggingface.co could not be reached");
      onProgress({ loadedBytes: 100, totalBytes: 100 });
      return FILES;
    },
    createRuntime: async () => {
      if (options.fail === "start") throw new Error("no WebAssembly");
      return options.runtime ?? { embed: async (batch) => (texts.push([...batch]), batch.map(vectorOf)) };
    },
  });
  const states: BrowserModelState["status"][] = [];
  model.subscribe(() => states.push(model.state().status));
  return { model, states, texts, downloads: () => downloads };
}

describe("the pin of the worker", () => {
  it("is the pin the page hands over with the files, passed on to the model", async () => {
    const seen: BrowserModelPin[] = [];
    const worker = fakeWorker(async (_files, pin) => {
      seen.push(pin);
      return async (texts) => texts.map(vectorOf);
    });
    const model = browserModel({ download: async () => FILES, createRuntime: workerRuntime(() => worker), pin: PIN });
    await model.load();
    expect(seen).toEqual([PIN]);
  });

  it("answers the runtime's requests from the files of that pin, whatever revision the address names, and nothing else", () => {
    const own = (revision: string) => `${PIN.host}/${PIN.id}/resolve/${revision}/config.json`;
    expect(pinnedFileFor(own(PIN.revision), PIN, FILES)).toBe(FILES.get("config.json"));
    expect(pinnedFileFor(own("main"), PIN, FILES)).toBe(FILES.get("config.json"));
    expect(pinnedFileFor(`${PIN.host}/${PIN.id}/resolve/main/tokenizer.json`, PIN, FILES)).toBeUndefined();
    // The default pin's repository is foreign to this pin.
    expect(pinnedFileFor(browserModelFileUrl({ path: "config.json", bytes: 2, sha256: "" }), PIN, FILES)).toBeUndefined();
  });
});

describe("browserModel", () => {
  it("shows the way from idle through the download and the start to ready, and loads only once", async () => {
    const { model, states, downloads } = controlled();
    expect(model.state()).toEqual({ status: "idle" });
    await Promise.all([model.load(), model.load()]);
    await model.load();
    expect(model.state()).toEqual({ status: "ready" });
    expect(states).toEqual(["downloading", "downloading", "downloading", "starting", "ready"]);
    expect(downloads()).toBe(1);
  });

  it("shows a failed download and keeps failing clearly, with no silent switch to another provider; a retry can succeed", async () => {
    let fail = true;
    const model = browserModel({
      download: async () => {
        if (fail) throw new JobRadarError("NETWORK", "huggingface.co could not be reached");
        return FILES;
      },
      createRuntime: async () => ({ embed: async (batch) => batch.map(vectorOf) }),
    });
    await expect(model.load()).rejects.toMatchObject({ code: "NETWORK" });
    expect(model.state()).toMatchObject({ status: "failed", error: { code: "NETWORK", message: expect.stringContaining("huggingface.co") } });
    await expect(model.embedder().embed(["cook"])).rejects.toMatchObject({ code: "NETWORK" });
    fail = false;
    // Only the user's "Try again" loads again; embed alone does not start a download.
    await expect(model.embedder().embed(["cook"])).rejects.toMatchObject({ code: "NETWORK" });
    await model.load();
    await expect(model.embedder().embed(["cook"])).resolves.toEqual([[0, 0, 1, 0]]);
    expect(model.state()).toEqual({ status: "ready" });
  });

  it("shows a model that cannot start as a failure with the reason", async () => {
    const { model } = controlled({ fail: "start" });
    await expect(model.load()).rejects.toMatchObject({ code: "UNSUPPORTED_CAPABILITY", message: expect.stringContaining("no WebAssembly") });
    expect(model.state().status).toBe("failed");
  });

  it("has an embedder that prefixes the texts with the prefix of the model constant and names the model and revision in its cache model", async () => {
    const { model, texts } = controlled();
    const embedder = model.embedder();
    expect(embedder.model).toMatch(/^browser\/Xenova\/multilingual-e5-small@[0-9a-f]{12}$/);
    await model.load();
    expect(await embedder.embed(["Backend Engineer", "Soup cook"])).toEqual([[1, 1, 0, 0], [0, 0, 1, 1]]);
    expect(texts).toEqual([["query: Backend Engineer", "query: Soup cook"]]);
    // The prefix is the one of the core's constant, not one of the app's own: a changed default changes it with the model.
    expect(texts[0]?.[0]).toBe(`${BROWSER_MODEL.textPrefix}Backend Engineer`);
  });

  it("takes the prefix from the pin it is given, and uses none for a model that needs none", async () => {
    const { textPrefix: _own, ...withoutPrefix } = BROWSER_MODEL;
    for (const [textPrefix, expected] of [["task: x | query: ", "task: x | query: cook"], [undefined, "cook"]] as const) {
      const texts: string[][] = [];
      const model = browserModel({
        download: async () => FILES,
        createRuntime: async () => ({ embed: async (batch) => (texts.push([...batch]), batch.map(vectorOf)) }),
        pin: textPrefix === undefined ? withoutPrefix : { ...withoutPrefix, textPrefix },
      });
      await model.load();
      await model.embedder().embed(["cook"]);
      expect(texts).toEqual([[expected]]);
    }
  });

  it("does not start the download by itself: while idle, embed fails with a typed error that names the settings", async () => {
    const { model, downloads, states } = controlled();
    await expect(model.embedder().embed(["cook"])).rejects.toMatchObject({
      code: "INVALID_CONFIG",
      message: expect.stringContaining("start the download under Settings > AI tasks"),
    });
    expect(downloads()).toBe(0);
    expect(states).toEqual([]);
    expect(model.state()).toEqual({ status: "idle" });
  });

  it("waits for a download the user started instead of failing or starting another", async () => {
    const { model, downloads } = controlled();
    const loading = model.load();
    const embedded = model.embedder().embed(["cook"]);
    await loading;
    await expect(embedded).resolves.toEqual([[0, 0, 1, 0]]);
    expect(downloads()).toBe(1);
  });

  it("lets Try again start a new load after a failure that happens before anything is awaited", async () => {
    let broken = true;
    const model = browserModel({
      download: () => {
        if (broken) throw new JobRadarError("NETWORK", "offline");
        return Promise.resolve(FILES);
      },
      createRuntime: async () => ({ embed: async (batch) => batch.map(vectorOf) }),
    });
    await expect(model.load()).rejects.toMatchObject({ code: "NETWORK" });
    broken = false;
    await expect(model.load()).resolves.toBeUndefined();
    expect(model.state()).toEqual({ status: "ready" });
  });

  it("moves to failed when the worker crashes after the start, and a retry starts a new worker", async () => {
    const errorListeners: ((event: { message?: string }) => void)[][] = [];
    const workers: ReturnType<typeof fakeWorker>[] = [];
    const model = browserModel({
      download: async () => FILES,
      createRuntime: workerRuntime(() => {
        const worker = fakeWorker(fakeModel);
        const listeners: ((event: { message?: string }) => void)[] = [];
        errorListeners.push(listeners);
        workers.push(worker);
        const add = worker.addEventListener.bind(worker) as (type: string, listener: unknown) => void;
        worker.addEventListener = ((type: string, listener: unknown) => {
          if (type === "error") listeners.push(listener as (event: { message?: string }) => void);
          else add(type, listener);
        }) as typeof worker.addEventListener;
        return worker;
      }),
    });
    await model.load();
    expect(model.state()).toEqual({ status: "ready" });
    errorListeners[0]?.forEach((listener) => listener({ message: "out of memory" }));
    expect(workers[0]?.terminated).toBe(true);
    expect(model.state()).toMatchObject({ status: "failed", error: { code: "UNSUPPORTED_CAPABILITY", message: expect.stringContaining("out of memory") } });
    await expect(model.embedder().embed(["cook"])).rejects.toMatchObject({ code: "UNSUPPORTED_CAPABILITY" });
    await model.load();
    expect(model.state()).toEqual({ status: "ready" });
    expect(workers).toHaveLength(2);
    await expect(model.embedder().embed(["cook"])).resolves.toEqual([[0, 0, 1, 0]]);
  });

  it("stops the worker when it fails to start through an error event", async () => {
    let fire: ((event: { message?: string }) => void) | undefined;
    const worker = fakeWorker(fakeModel);
    const original = worker.addEventListener.bind(worker) as (type: string, listener: unknown) => void;
    worker.addEventListener = ((type: string, listener: unknown) => {
      if (type === "error") fire = listener as (event: { message?: string }) => void;
      else original(type, listener);
    }) as typeof worker.addEventListener;
    worker.postMessage = () => {};
    const starting = workerRuntime(() => worker)(FILES, PIN);
    fire?.({ message: "bad script" });
    await expect(starting).rejects.toMatchObject({ code: "UNSUPPORTED_CAPABILITY" });
    expect(worker.terminated).toBe(true);
  });

  it("serves the dense stage: postings are ranked by the fake model and the vectors are kept", async () => {
    const { model } = controlled();
    await model.load();
    const master: ProfileMaster = { positions: [], skills: [], languages: [], education: [], certifications: [], contact: [] };
    const variant: ProfileVariant = { id: "v", label: "Test", targetRole: "Backend Engineer", rolePresets: [], skillWeights: [], conditions: {}, factIds: [] };
    const job = (id: string, title: string): RankableJob => ({ id, source: "fakeboard", company: "Quillfeather Example GmbH", title, locations: ["Berlin"], workModel: "remote", remote: true, url: `https://fakeboard.invalid/${id}` });
    const result = await rankJobs([job("t1", "Cook"), job("t2", "Backend Engineer")], variant, {
      dense: { embedder: model.embedder(), store: memoryVectorStore(), queryBuilder: "target-role", master },
    });
    expect(result.jobs.map((entry) => entry.job.id)).toEqual(["t2", "t1"]);
    expect(result.stages.find((s) => s.stage === "dense")).toMatchObject({ stage: "dense", ran: true, embedded: 3 });
  });
});

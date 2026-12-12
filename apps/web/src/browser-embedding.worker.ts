import { BROWSER_MODEL, JobRadarError } from "@job-radar/core";
import { env, pipeline } from "@huggingface/transformers";
import ortWasmFactoryUrl from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";
import ortWasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import { serveEmbedding, type CreateEmbedTexts } from "./browser-embedding-protocol.js";

/**
 * The embedding worker: runs the transformers.js runtime (bundled with the app, so no foreign script runs on the page) on
 * the model files that the page downloaded and checked against the pin. It has no network of its own: every file the
 * runtime asks for comes from those files, whatever revision the runtime names in the address, and a file that is not among
 * them is not found. The ONNX runtime's WebAssembly files are served by the app too.
 */

/** Texts per run of the model: a batch of long postings at once would need more memory than a phone has. */
const BATCH_SIZE = 8;

const createEmbedTexts: CreateEmbedTexts = async (files) => {
  const prefix = `${BROWSER_MODEL.host}/${BROWSER_MODEL.id}/resolve/`;
  env.allowLocalModels = false;
  env.allowRemoteModels = false;
  env.useBrowserCache = false;
  env.useWasmCache = false;
  env.useCustomCache = true;
  env.customCache = {
    // The runtime's address names a revision (some of its requests name "main"); the answer is always the pinned file.
    match: async (address) => {
      const path = address.startsWith(prefix) ? address.slice(prefix.length).split("/").slice(1).join("/") : undefined;
      const bytes = path === undefined ? undefined : files.get(path);
      return bytes ? new Response(bytes as BodyInit) : undefined;
    },
    put: async () => {},
  };
  env.fetch = async () => {
    throw new JobRadarError("NETWORK", "The embedding worker does not use the network");
  };
  const wasm = env.backends.onnx.wasm;
  // Without it the runtime would load its WebAssembly from a CDN, which the page's policy does not cover in a worker.
  if (!wasm) throw new JobRadarError("UNSUPPORTED_CAPABILITY", "The WebAssembly backend of the runtime is not available");
  wasm.wasmPaths = { mjs: ortWasmFactoryUrl, wasm: ortWasmUrl };
  // The worker is the thread that runs the model; a page that is not cross-origin isolated has no threads to add.
  wasm.numThreads = 1;
  wasm.proxy = false;
  const extractor = await pipeline("feature-extraction", BROWSER_MODEL.id, { revision: BROWSER_MODEL.revision, dtype: "q8", device: "wasm" });
  return async (texts) => {
    const vectors: number[][] = [];
    for (let start = 0; start < texts.length; start += BATCH_SIZE) {
      const output = await extractor(texts.slice(start, start + BATCH_SIZE), { pooling: "mean", normalize: true });
      vectors.push(...(output.tolist() as number[][]));
    }
    return vectors;
  };
};

serveEmbedding(self as unknown as Parameters<typeof serveEmbedding>[0], createEmbedTexts);

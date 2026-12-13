/**
 * The pinned weights of the browser embedding model: the commit of the model repository and, per file, its size and
 * SHA-256. This file is written by `npm run pin:browser-model` (scripts/pin-browser-model.ts); do not edit it by hand.
 *
 * Each run pins one commit of the model repository, so the app downloads only weights it can check: a file whose size
 * or hash differs from this list is never used. `isBrowserModelPinned` is false only for a pin with an empty or
 * all-zero revision or hash, and then the app refuses to download instead of fetching unverified weights.
 */
export const BROWSER_MODEL_REVISION = "761b726dd34fb83930e26aab4e9ac3899aa1fa78";

export const BROWSER_MODEL_FILES: readonly { path: string; bytes: number; sha256: string }[] = [
  { path: "config.json", bytes: 658, sha256: "cb99455288675345e1a4f411438d5d0adbba5fbd3a67ea4fb03c015433b996c1" },
  { path: "onnx/model_quantized.onnx", bytes: 118308185, sha256: "f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193" },
  { path: "tokenizer.json", bytes: 17082730, sha256: "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39" },
  { path: "tokenizer_config.json", bytes: 443, sha256: "a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b" },
];

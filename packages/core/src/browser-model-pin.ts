/**
 * The pinned weights of the browser embedding model: the commit of the model repository and, per file, its size and
 * SHA-256. This file is written by `npm run pin:browser-model` (scripts/pin-browser-model.ts); do not edit it by hand.
 *
 * Until the script has run, the revision and the hashes are all zeros: `isBrowserModelPinned` is false and the app
 * refuses to download the model instead of fetching unverified weights.
 */
export const BROWSER_MODEL_REVISION = "0000000000000000000000000000000000000000";

export const BROWSER_MODEL_FILES: readonly { path: string; bytes: number; sha256: string }[] = [
  { path: "config.json", bytes: 0, sha256: "0000000000000000000000000000000000000000000000000000000000000000" },
  { path: "onnx/model_quantized.onnx", bytes: 0, sha256: "0000000000000000000000000000000000000000000000000000000000000000" },
  { path: "tokenizer.json", bytes: 0, sha256: "0000000000000000000000000000000000000000000000000000000000000000" },
  { path: "tokenizer_config.json", bytes: 0, sha256: "0000000000000000000000000000000000000000000000000000000000000000" },
];

import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BROWSER_MODEL, isCommitRevision } from "@job-radar/core";

/**
 * Pins the weights of the browser embedding model: finds the commit of the model repository (or takes the one given with
 * `--revision <commit>`), downloads each file of the model at that commit, and writes the commit and each file's size and
 * SHA-256 to `packages/core/src/browser-model-pin.ts`. Run it with network access to the model host, read the diff, and
 * commit it; tests and the app never download the weights.
 *
 *   npm run pin:browser-model [-- --revision <40-digit commit>]
 */
const target = fileURLToPath(new URL("../packages/core/src/browser-model-pin.ts", import.meta.url));

async function latestCommit(): Promise<string> {
  const response = await fetch(`${BROWSER_MODEL.host}/api/models/${BROWSER_MODEL.id}`);
  if (!response.ok) throw new Error(`The model host answered HTTP ${response.status} for the model's commit`);
  const body: unknown = await response.json();
  const sha = typeof body === "object" && body !== null && "sha" in body ? body.sha : undefined;
  if (typeof sha !== "string") throw new Error("The model host named no commit");
  return sha;
}

const flag = process.argv.indexOf("--revision");
const revision = flag === -1 ? await latestCommit() : (process.argv[flag + 1] ?? "");
if (!isCommitRevision(revision)) throw new Error(`"${revision}" is not a full commit hash of 40 hex digits; a branch or tag cannot be pinned`);

const files: { path: string; bytes: number; sha256: string }[] = [];
for (const { path } of BROWSER_MODEL.files) {
  const response = await fetch(`${BROWSER_MODEL.host}/${BROWSER_MODEL.id}/resolve/${revision}/${path}`);
  if (!response.ok) throw new Error(`${path}: the model host answered HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  files.push({ path, bytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex") });
  process.stdout.write(`${path}: ${bytes.byteLength} bytes\n`);
}

const lines = files.map((file) => `  { path: ${JSON.stringify(file.path)}, bytes: ${file.bytes}, sha256: ${JSON.stringify(file.sha256)} },`);
writeFileSync(
  target,
  `/**
 * The pinned weights of the browser embedding model: the commit of the model repository and, per file, its size and
 * SHA-256. This file is written by \`npm run pin:browser-model\` (scripts/pin-browser-model.ts); do not edit it by hand.
 *
 * Each run pins one commit of the model repository, so the app downloads only weights it can check: a file whose size
 * or hash differs from this list is never used. \`isBrowserModelPinned\` is false only for a pin with an empty or
 * all-zero revision or hash, and then the app refuses to download instead of fetching unverified weights.
 */
export const BROWSER_MODEL_REVISION = ${JSON.stringify(revision)};

export const BROWSER_MODEL_FILES: readonly { path: string; bytes: number; sha256: string }[] = [
${lines.join("\n")}
];
`,
);
process.stdout.write(`Pinned ${BROWSER_MODEL.id} at ${revision} in ${target}\n`);

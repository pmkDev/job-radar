import { BROWSER_MODEL_FILES, BROWSER_MODEL_REVISION } from "./browser-model-pin.js";
import { JobRadarError } from "./errors.js";

/** One file of the model: where it lies in the repository, and the size and SHA-256 (64 hex digits) it must have. */
export interface BrowserModelFile {
  path: string;
  bytes: number;
  sha256: string;
}

/** What the browser downloads once to embed texts on the device: a model repository at one commit, file by file. */
export interface BrowserModelPin {
  /** The model's id in the repository, for example `Xenova/multilingual-e5-small`. */
  id: string;
  /** The host the files are asked from. */
  host: string;
  /** Hosts the files may be redirected to (large files lie on a content delivery network of the same service). */
  redirectHosts: readonly string[];
  /** A full commit hash (40 hex digits), never a branch or a tag: a branch can change what the page downloads. */
  revision: string;
  files: readonly BrowserModelFile[];
  /** Put in front of every text before it is embedded (the model's training prefix); none for a model that needs none. */
  textPrefix?: string;
}

/**
 * A model the browser could run for the embedding task. The eval compares the candidates; the app runs the one named by
 * `BROWSER_EMBEDDING_MODEL_ID`. A candidate has no revision here: the revision of the model that runs in the app is the
 * pin (`BROWSER_MODEL_REVISION`), and the eval resolves a commit for the others when it is run by hand.
 */
export interface BrowserModelCandidate {
  /** The model's id in the repository. */
  id: string;
  /** Short name for reports. */
  label: string;
  /**
   * The prefix of every text. The embedder interface does not tell a query from a posting, so each model gets the prefix its
   * authors name for symmetric comparison (text against text), for queries and postings alike.
   */
  textPrefix: string;
}

/** The models the eval compares for the browser default. Adding one here adds it to the comparison; it does not make it the default. */
export const BROWSER_MODEL_CANDIDATES: readonly BrowserModelCandidate[] = [
  { id: "Xenova/multilingual-e5-small", label: "multilingual E5 small", textPrefix: "query: " },
  { id: "onnx-community/embeddinggemma-300m-ONNX", label: "EmbeddingGemma 300M", textPrefix: "task: sentence similarity | query: " },
];

/**
 * The browser embedding model of the app and the default of the eval's comparison: the only line to change when the
 * default changes (then run `npm run pin:browser-model`, which writes the revision and the file hashes of the new model).
 * The matching spec's eval decides; the candidate until the maintainer's run on the real dataset is multilingual E5 small.
 */
export const BROWSER_EMBEDDING_MODEL_ID = "Xenova/multilingual-e5-small";

/** The candidate with the id, or `INVALID_CONFIG` when the id is not one of `BROWSER_MODEL_CANDIDATES`. */
export function browserModelCandidate(id: string): BrowserModelCandidate {
  const found = BROWSER_MODEL_CANDIDATES.find((candidate) => candidate.id === id);
  if (found === undefined) throw new JobRadarError("INVALID_CONFIG", `"${id}" is not a browser model candidate; the candidates are ${BROWSER_MODEL_CANDIDATES.map((candidate) => candidate.id).join(", ")}`);
  return found;
}

export const BROWSER_MODEL: BrowserModelPin = {
  id: BROWSER_EMBEDDING_MODEL_ID,
  host: "https://huggingface.co",
  redirectHosts: ["https://cas-bridge.xethub.hf.co"],
  revision: BROWSER_MODEL_REVISION,
  files: BROWSER_MODEL_FILES,
  textPrefix: browserModelCandidate(BROWSER_EMBEDDING_MODEL_ID).textPrefix,
};

/**
 * The origins the page may connect to for the model download. This is what the Content Security Policy admits for it, and
 * nothing else; a change here is a change of what the page may connect to.
 */
export const BROWSER_MODEL_ORIGINS: readonly string[] = [...new Set([BROWSER_MODEL.host, ...BROWSER_MODEL.redirectHosts].map((address) => new URL(address).origin))];

const COMMIT = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;

/** Whether the revision is a full commit hash, so that it names one state of the repository for good. */
export function isCommitRevision(revision: string): boolean {
  return COMMIT.test(revision);
}

/** Whether the pin names real weights: a commit and, for every file, a size and a hash, none of them the zeros that stand for "not pinned yet". */
export function isBrowserModelPinned(pin: BrowserModelPin = BROWSER_MODEL): boolean {
  const notZero = (digits: string) => /[1-9a-f]/.test(digits);
  return (
    isCommitRevision(pin.revision) &&
    notZero(pin.revision) &&
    pin.files.length > 0 &&
    pin.files.every((file) => file.bytes > 0 && SHA256.test(file.sha256) && notZero(file.sha256))
  );
}

/** The address of one file of the model at the pinned revision. */
export function browserModelFileUrl(file: BrowserModelFile, pin: BrowserModelPin = BROWSER_MODEL): string {
  return `${pin.host}/${pin.id}/resolve/${pin.revision}/${file.path}`;
}

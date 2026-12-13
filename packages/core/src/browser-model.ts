import { BROWSER_MODEL_FILES, BROWSER_MODEL_REVISION } from "./browser-model-pin.js";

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
}

/** The model id of the browser embedding task. The matching spec's eval decides whether it stays; this is the candidate until then. */
export const BROWSER_EMBEDDING_MODEL_ID = "Xenova/multilingual-e5-small";

export const BROWSER_MODEL: BrowserModelPin = {
  id: BROWSER_EMBEDDING_MODEL_ID,
  host: "https://huggingface.co",
  redirectHosts: ["https://cas-bridge.xethub.hf.co"],
  revision: BROWSER_MODEL_REVISION,
  files: BROWSER_MODEL_FILES,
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

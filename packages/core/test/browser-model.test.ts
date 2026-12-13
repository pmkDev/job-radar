import { describe, expect, it } from "vitest";
import { BROWSER_EMBEDDING_MODEL_ID, BROWSER_MODEL, BROWSER_MODEL_CANDIDATES, BROWSER_MODEL_ORIGINS, browserModelCandidate, browserModelFileUrl, isBrowserModelPinned, isCommitRevision, type BrowserModelPin } from "../src/browser-model.js";
import { AI_TASKS } from "../src/ai-tasks.js";

const pinned: BrowserModelPin = {
  id: "Invented/model",
  host: "https://models.example.invalid",
  redirectHosts: [],
  revision: "0123456789abcdef0123456789abcdef01234567",
  files: [{ path: "onnx/model.onnx", bytes: 3, sha256: "a".repeat(64) }],
};

describe("the default browser model", () => {
  it("is one of the candidates, and the registry, the pin and the text prefix all follow the one constant", () => {
    expect(BROWSER_MODEL_CANDIDATES.map((candidate) => candidate.id)).toContain(BROWSER_EMBEDDING_MODEL_ID);
    expect(BROWSER_MODEL.id).toBe(BROWSER_EMBEDDING_MODEL_ID);
    expect(AI_TASKS.embedding.defaults.model).toBe(BROWSER_EMBEDDING_MODEL_ID);
    expect(BROWSER_MODEL.textPrefix).toBe(browserModelCandidate(BROWSER_EMBEDDING_MODEL_ID).textPrefix);
  });

  it("lists two candidates with distinct ids and refuses an id that is not one", () => {
    expect(new Set(BROWSER_MODEL_CANDIDATES.map((candidate) => candidate.id)).size).toBe(BROWSER_MODEL_CANDIDATES.length);
    expect(BROWSER_MODEL_CANDIDATES.length).toBe(2);
    expect(() => browserModelCandidate("Invented/other-model")).toThrowError(expect.objectContaining({ code: "INVALID_CONFIG" }));
  });
});

describe("the pinned browser model", () => {
  it("names a commit, never a moving reference such as main", () => {
    expect(isCommitRevision(BROWSER_MODEL.revision)).toBe(true);
    for (const moving of ["main", "master", "refs/pr/1", "v1", "HEAD", "0123456", "0123456789ABCDEF0123456789ABCDEF01234567"]) expect(isCommitRevision(moving)).toBe(false);
  });

  it("is the model the embedding task names, and every address of it lies under the pinned revision on the pinned host", () => {
    expect(AI_TASKS.embedding.defaults.model).toBe(BROWSER_MODEL.id);
    expect(BROWSER_MODEL.files.length).toBeGreaterThan(0);
    for (const file of BROWSER_MODEL.files) {
      const address = browserModelFileUrl(file);
      expect(address).toBe(`${BROWSER_MODEL.host}/${BROWSER_MODEL.id}/resolve/${BROWSER_MODEL.revision}/${file.path}`);
      expect(address).not.toContain("/main/");
      expect(BROWSER_MODEL_ORIGINS).toContain(new URL(address).origin);
    }
  });

  it("admits the model host and the hosts it redirects to over https, and nothing else", () => {
    expect(BROWSER_MODEL_ORIGINS).toContain("https://huggingface.co");
    for (const origin of BROWSER_MODEL_ORIGINS) expect(origin).toMatch(/^https:\/\/[a-z0-9.-]+$/);
  });

  it("holds a size and a SHA-256 for every file once pinned", () => {
    expect(isBrowserModelPinned(pinned)).toBe(true);
    expect(isBrowserModelPinned({ ...pinned, revision: "main" })).toBe(false);
    expect(isBrowserModelPinned({ ...pinned, revision: "0".repeat(40) })).toBe(false);
    expect(isBrowserModelPinned({ ...pinned, files: [] })).toBe(false);
    expect(isBrowserModelPinned({ ...pinned, files: [{ path: "a", bytes: 3, sha256: "0".repeat(64) }] })).toBe(false);
    expect(isBrowserModelPinned({ ...pinned, files: [{ path: "a", bytes: 0, sha256: "a".repeat(64) }] })).toBe(false);
    expect(isBrowserModelPinned({ ...pinned, files: [{ path: "a", bytes: 3, sha256: "a".repeat(63) }] })).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { isOutdatedShellCache, routeOf } from "../src/service-worker-routing.js";

const SCOPE = "https://pages.example.invalid/job-radar/";
const PRECACHE = ["assets/index-abc123.js", "assets/index-def456.css", "index.html"];

describe("service worker routing", () => {
  it("serves the start page, with or without index.html, a query or a fragment, from the cache", () => {
    for (const url of [SCOPE, `${SCOPE}index.html`, `${SCOPE}?utm=1`, `${SCOPE}#/job/1`]) {
      expect(routeOf(url, SCOPE, PRECACHE), url).toEqual({ kind: "shell", file: "index.html" });
    }
  });

  it("serves the precached files of the shell from the cache", () => {
    expect(routeOf(`${SCOPE}assets/index-abc123.js`, SCOPE, PRECACHE)).toEqual({ kind: "shell", file: "assets/index-abc123.js" });
    expect(routeOf(`${SCOPE}assets/index-def456.css`, SCOPE, PRECACHE)).toEqual({ kind: "shell", file: "assets/index-def456.css" });
  });

  it("leaves everything else to the network: files that are not precached, model weights and other pages of the origin", () => {
    for (const url of [
      `${SCOPE}assets/ort-wasm-simd-threaded-xyz.wasm`,
      `${SCOPE}assets/browser-embedding.worker-xyz.js`,
      `${SCOPE}manifest.webmanifest`,
      "https://pages.example.invalid/other/index.html",
    ]) {
      expect(routeOf(url, SCOPE, PRECACHE), url).toEqual({ kind: "network" });
    }
  });

  it("leaves requests to other origins to the network, even for a path that looks like a shell file", () => {
    for (const url of [
      "https://boards-api.example.invalid/v1/boards/acme/jobs",
      "https://api.example.invalid/v1/messages",
      "https://proxy.example.invalid/job-radar/assets/index-abc123.js",
      "https://models.example.invalid/model/resolve/main/model.onnx",
      "http://localhost:11434/v1/chat/completions",
    ]) {
      expect(routeOf(url, SCOPE, PRECACHE), url).toEqual({ kind: "network" });
    }
  });

  it("leaves a request that is not an address to the network", () => {
    expect(routeOf("not an address", SCOPE, PRECACHE)).toEqual({ kind: "network" });
  });
});

describe("caches a new service worker removes", () => {
  it("removes the shells of other builds and keeps its own, the downloaded embedding model and foreign caches", () => {
    const current = "job-radar-shell-bbbb";
    const names = ["job-radar-shell-aaaa", current, "job-radar-browser-model", "another-page-of-the-origin"];
    expect(names.filter((name) => isOutdatedShellCache(name, current))).toEqual(["job-radar-shell-aaaa"]);
  });
});

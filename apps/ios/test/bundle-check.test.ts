import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isNodeOnly } from "../vite.config.js";
import { bundleCode, bundleCodeOf } from "./support/bundle.js";

describe("iOS bundle: no Node-only modules", () => {
  it("builds from the browser entry points of the core and the sources", async () => {
    const code = await bundleCode();

    expect(code).toContain("loadJobs");
    expect(code).not.toMatch(/\brequire\(["']node:/);
  });

  it("fails the build when a module imports a Node-only module", async () => {
    const entry = fileURLToPath(new URL("./fixtures/node-only-entry.ts", import.meta.url));

    await expect(bundleCodeOf(entry)).rejects.toThrow(/must not import the Node-only module "node:fs"/);
  });

  it("knows Node's modules with and without the node: prefix", () => {
    expect(["node:fs", "fs", "fs/promises", "path"].every(isNodeOnly)).toBe(true);
    expect(["@job-radar/core", "core-js/actual/url"].some(isNodeOnly)).toBe(false);
  });
});

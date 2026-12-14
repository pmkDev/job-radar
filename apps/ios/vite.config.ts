import { builtinModules } from "node:module";
import { fileURLToPath } from "node:url";
import { defaultClientConditions, defineConfig, type Plugin } from "vite";

/** Where the bundle goes: a resource of the app target, which the Swift package copies into the app. */
export const BUNDLE_DIRECTORY = fileURLToPath(new URL("./Sources/JobRadar/Resources", import.meta.url));
export const BUNDLE_FILE = "job-radar-core.js";

const NODE_BUILTINS = new Set(builtinModules);

/** Whether an import names a Node-only module (`node:fs`, `fs`, `fs/promises` …), which JavaScriptCore does not have. */
export function isNodeOnly(id: string): boolean {
  return id.startsWith("node:") || NODE_BUILTINS.has(id) || NODE_BUILTINS.has(id.split("/")[0] ?? id);
}

/**
 * Fails the build when any module of the bundle imports a Node-only module. The core keeps them in its Node entry point
 * (`@job-radar/core/node`), which the bundle must never reach.
 */
export function noNodeModules(): Plugin {
  return {
    name: "job-radar-no-node-modules",
    enforce: "pre",
    resolveId(id, importer) {
      if (isNodeOnly(id)) this.error(`The iOS bundle must not import the Node-only module "${id}" (imported by ${importer ?? "the entry"})`);
      return null;
    },
  };
}

/**
 * Builds the JavaScript side of the iOS bridge (`bridge/javascriptcore.ts`) with the browser entry points of the core and the
 * sources into one classic script that JavaScriptCore evaluates. It defines the global `jobRadar` with `loadJobs` and
 * `loadDescription`.
 * Workspace packages resolve to their TypeScript sources through the "job-radar-source" condition, so no package build
 * is needed first.
 */
export default defineConfig({
  resolve: { conditions: ["job-radar-source", ...defaultClientConditions] },
  plugins: [noNodeModules()],
  build: {
    outDir: BUNDLE_DIRECTORY,
    emptyOutDir: false,
    target: "es2022",
    minify: false,
    sourcemap: false,
    lib: {
      entry: fileURLToPath(new URL("./bridge/javascriptcore.ts", import.meta.url)),
      formats: ["iife"],
      name: "jobRadar",
      fileName: () => BUNDLE_FILE,
    },
  },
});

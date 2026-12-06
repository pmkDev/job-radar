import { defaultClientConditions, defineConfig } from "vite";

/**
 * Builds the web app as static files. Workspace packages resolve to their TypeScript sources through
 * the "job-radar-source" export condition, so the app needs no package build first. Asset paths are
 * relative (`base: "./"`), so the build works from any folder, for example a GitHub Pages subpath.
 */
export default defineConfig({
  base: "./",
  resolve: { conditions: ["job-radar-source", ...defaultClientConditions] },
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
});

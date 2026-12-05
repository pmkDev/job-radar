import { defaultServerConditions } from "vite";
import { defineConfig } from "vitest/config";

/**
 * Runs every workspace (each has its own vitest.config.ts) plus the repository-level tests in
 * test/. Workspace packages resolve to their TypeScript sources through the "job-radar-source"
 * export condition, so tests need no build first.
 */
export default defineConfig({
  ssr: { resolve: { conditions: ["job-radar-source", ...defaultServerConditions] } },
  test: {
    projects: [
      "packages/*",
      "apps/*",
      { extends: true, test: { name: "repository", include: ["test/**/*.test.ts"] } },
    ],
  },
});

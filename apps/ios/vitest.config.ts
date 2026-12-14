import { defaultServerConditions } from "vite";
import { defineProject } from "vitest/config";

/** Resolves workspace packages to their TypeScript sources, so tests need no build first. */
export default defineProject({
  ssr: { resolve: { conditions: ["job-radar-source", ...defaultServerConditions] } },
});

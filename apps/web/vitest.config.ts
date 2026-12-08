import { defaultServerConditions, mergeConfig } from "vite";
import { defineProject } from "vitest/config";
import viteConfig from "./vite.config.js";

/** The app's Vite settings (JSX, source condition) plus the source condition for tests that run in Node. */
export default mergeConfig(
  viteConfig,
  defineProject({
    test: { setupFiles: ["./test/support/reset-address.ts"] },
    ssr: { resolve: { conditions: ["job-radar-source", ...defaultServerConditions] } },
  }),
);

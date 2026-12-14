import { fileURLToPath } from "node:url";
import { build, type InlineConfig } from "vite";

const CONFIG_FILE = fileURLToPath(new URL("../../vite.config.ts", import.meta.url));

/** The code of the first chunk a Vite build writes; the build itself is kept in memory. */
async function builtCode(config: InlineConfig): Promise<string> {
  const output = await build({ logLevel: "silent", ...config, build: { ...config.build, write: false } });
  const results = Array.isArray(output) ? output : [output];
  for (const result of results) {
    if (!("output" in result)) continue;
    for (const file of result.output) if (file.type === "chunk") return file.code;
  }
  throw new Error("The build wrote no chunk");
}

/** The bundle as `npm run build` writes it for the app, built from the sources in memory. */
export function bundleCode(): Promise<string> {
  return builtCode({ configFile: CONFIG_FILE });
}

/** The same build for another entry point, to show what the build does with it. */
export function bundleCodeOf(entry: string): Promise<string> {
  return builtCode({ configFile: CONFIG_FILE, build: { lib: { entry, formats: ["iife"], name: "probe", fileName: () => "probe.js" } } });
}

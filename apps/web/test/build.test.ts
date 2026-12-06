import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { afterAll, describe, expect, it } from "vitest";

const appRoot = fileURLToPath(new URL("..", import.meta.url));
const outDir = mkdtempSync(join(tmpdir(), "job-radar-web-build-"));

function filesUnder(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(outDir, join(entry.parentPath, entry.name)).replaceAll("\\", "/"));
}

afterAll(() => rmSync(outDir, { recursive: true, force: true }));

describe("production build", () => {
  it("is static HTML, JavaScript and CSS only, with relative asset paths", { timeout: 60_000 }, async () => {
    await build({ root: appRoot, configFile: join(appRoot, "vite.config.ts"), logLevel: "silent", build: { outDir, emptyOutDir: true } });

    const files = filesUnder(outDir);
    expect(files).toContain("index.html");
    expect(files.filter((file) => !/\.(?:html|js|css)$/.test(file))).toEqual([]);
    const html = readFileSync(join(outDir, "index.html"), "utf8");
    expect(html).toMatch(/src="\.\/assets\/[^"]+\.js"/);
    expect(html).not.toMatch(/(?:src|href)="\/(?!\/)/);
  });
});

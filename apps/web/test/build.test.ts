import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultPlugins } from "@job-radar/sources";
import { build, createServer, loadEnv } from "vite";
import { afterAll, describe, expect, it } from "vitest";
import { contentSecurityPolicy } from "../src/content-security-policy.js";

const appRoot = fileURLToPath(new URL("..", import.meta.url));
const outDir = mkdtempSync(join(tmpdir(), "job-radar-web-build-"));

function filesUnder(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(outDir, join(entry.parentPath, entry.name)).replaceAll("\\", "/"));
}

afterAll(() => rmSync(outDir, { recursive: true, force: true }));

describe("production build", () => {
  let building: Promise<unknown> | undefined;
  /** Builds once, for the first test that needs the page. */
  const built = () => (building ??= build({ root: appRoot, configFile: join(appRoot, "vite.config.ts"), logLevel: "silent", build: { outDir, emptyOutDir: true } }));

  it("is static HTML, JavaScript and CSS only, with relative asset paths", { timeout: 60_000 }, async () => {
    await built();

    const files = filesUnder(outDir);
    expect(files).toContain("index.html");
    expect(files.filter((file) => !/\.(?:html|js|css)$/.test(file))).toEqual([]);
    const html = readFileSync(join(outDir, "index.html"), "utf8");
    expect(html).toMatch(/src="\.\/assets\/[^"]+\.js"/);
    expect(html).not.toMatch(/(?:src|href)="\/(?!\/)/);
  });

  it("carries the content security policy of its sources and AI providers", { timeout: 60_000 }, async () => {
    await built();
    const html = readFileSync(join(outDir, "index.html"), "utf8");
    const policies = [...html.matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/g)].map(([, content]) => (content ?? "").replaceAll("&amp;", "&"));
    expect(policies).toEqual([contentSecurityPolicy({ plugins: defaultPlugins, proxyUrl: loadEnv("production", appRoot, "VITE_").VITE_JOB_RADAR_PROXY_URL })]);
    const [policy = ""] = policies;
    expect(policy).toContain("script-src 'self';");
    const connect = /connect-src ([^;]*)/.exec(policy)?.[1]?.split(" ") ?? [];
    expect(connect).toEqual(expect.arrayContaining(["https://api.anthropic.com", "https://generativelanguage.googleapis.com", "https://api.openai.com", "http://localhost:11434"]));
    expect(connect).not.toContain("*");
    // The policy comes after the charset, which has to be early in the file, and before every script and stylesheet, so that it governs them.
    const at = html.indexOf("Content-Security-Policy");
    expect(html.indexOf('<meta charset="utf-8"')).toBeLessThan(at);
    expect(at).toBeLessThan(html.indexOf("<script"));
    expect(at).toBeLessThan(html.indexOf("<link"));
    expect(html).not.toContain("policy:build");
  });

  it("sets no policy in the development server, where a freely chosen AI endpoint must work", async () => {
    const server = await createServer({ root: appRoot, configFile: join(appRoot, "vite.config.ts"), logLevel: "silent", server: { middlewareMode: true } });
    try {
      const html = await server.transformIndexHtml("/index.html", readFileSync(join(appRoot, "index.html"), "utf8"));
      expect(html).not.toContain("Content-Security-Policy");
    } finally {
      await server.close();
    }
  });
});

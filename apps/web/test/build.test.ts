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

  it("is static HTML, JavaScript, CSS and WebAssembly only, in index.html and assets/, with relative asset paths", { timeout: 60_000 }, async () => {
    await built();

    const files = filesUnder(outDir);
    expect(files).toContain("index.html");
    expect(files.filter((file) => !/\.(?:html|js|css|wasm)$/.test(file))).toEqual([]);
    // What the Pages workflow allows in the artifact: index.html and assets/.
    expect(files.filter((file) => file !== "index.html" && !file.startsWith("assets/"))).toEqual([]);
    const html = readFileSync(join(outDir, "index.html"), "utf8");
    expect(html).toMatch(/src="\.\/assets\/[^"]+\.js"/);
    expect(html).not.toMatch(/(?:src|href)="\/(?!\/)/);
  });

  it("serves the browser model's runtime itself: a worker with the runtime and the one WebAssembly build it uses, loaded only when the model is", { timeout: 60_000 }, async () => {
    await built();

    const files = filesUnder(outDir);
    const worker = files.filter((file) => /^assets\/browser-embedding\.worker-[^/]+\.js$/.test(file));
    const wasm = files.filter((file) => file.endsWith(".wasm"));
    const loader = files.filter((file) => /^assets\/ort-wasm-simd-threaded-[^/]+\.js$/.test(file));
    expect(worker).toHaveLength(1);
    expect(wasm).toHaveLength(1);
    expect(loader).toHaveLength(1);
    const code = readFileSync(join(outDir, worker[0] ?? ""), "utf8");
    // The worker names the files it uses by their built names (the runtime's own default address on a CDN is replaced before the model starts).
    expect(code).toContain(wasm[0]?.replace("assets/", "") ?? "");
    expect(code).toContain(loader[0]?.replace("assets/", "") ?? "");
    // The page's own script only starts the worker; the runtime is not part of it.
    const entry = files.filter((file) => /^assets\/index-[^/]+\.js$/.test(file));
    expect(entry).toHaveLength(1);
    const main = readFileSync(join(outDir, entry[0] ?? ""), "utf8");
    expect(main).toContain(worker[0]?.replace("assets/", "") ?? "");
    expect(main).not.toContain("onnxruntime");
    expect(main).not.toContain("ort-wasm");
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

describe("production build of a self-hosted page", () => {
  /** Builds into its own folder with the variables set, and returns the connect-src sources of the page. */
  async function connectSources(variables: Record<string, string>): Promise<string[]> {
    const out = mkdtempSync(join(tmpdir(), "job-radar-web-self-hosted-"));
    const before = Object.fromEntries(Object.keys(variables).map((name) => [name, process.env[name]]));
    Object.assign(process.env, variables);
    try {
      await build({ root: appRoot, configFile: join(appRoot, "vite.config.ts"), logLevel: "silent", build: { outDir: out, emptyOutDir: true } });
      const html = readFileSync(join(out, "index.html"), "utf8");
      const policy = /Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1] ?? "";
      return (policy.split(";").map((part) => part.trim().split(/\s+/)).find(([key]) => key === "connect-src") ?? []).slice(1).map((source) => source.replaceAll("&#39;", "'"));
    } finally {
      for (const [name, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      rmSync(out, { recursive: true, force: true });
    }
  }

  it("puts the proxy path and the AI endpoints of the build into the policy", { timeout: 60_000 }, async () => {
    const sources = await connectSources({ VITE_JOB_RADAR_PROXY_URL: "/proxy", VITE_JOB_RADAR_AI_ENDPOINTS: "https://llm.example.invalid/v1, http://localhost:8000/v1" });
    expect(sources).toContain("'self'");
    expect(sources).toContain("https://llm.example.invalid");
    expect(sources).toContain("http://localhost:8000");
  });

  it("stops when an AI endpoint of the build is not usable", { timeout: 60_000 }, async () => {
    await expect(connectSources({ VITE_JOB_RADAR_AI_ENDPOINTS: "http://llm.example.invalid/v1" })).rejects.toThrow(/Invalid AI endpoint/);
  });
});

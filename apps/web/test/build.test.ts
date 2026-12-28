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

/** The web app manifest, its icons and the service worker, the only files besides index.html and assets/ (the Pages workflow allows exactly these). */
const PWA_FILES = ["manifest.webmanifest", "icon-192.png", "icon-512.png", "apple-touch-icon.png", "service-worker.js"];

afterAll(() => rmSync(outDir, { recursive: true, force: true }));

describe("production build", () => {
  let building: Promise<unknown> | undefined;
  /** Builds once, for the first test that needs the page. */
  const built = () => (building ??= build({ root: appRoot, configFile: join(appRoot, "vite.config.ts"), logLevel: "silent", build: { outDir, emptyOutDir: true } }));

  it("is static HTML, JavaScript, CSS and WebAssembly only, in index.html and assets/, with relative asset paths", { timeout: 60_000 }, async () => {
    await built();

    const files = filesUnder(outDir);
    expect(files).toContain("index.html");
    expect(files.filter((file) => !/\.(?:html|js|css|wasm)$/.test(file) && !PWA_FILES.includes(file))).toEqual([]);
    // What the Pages workflow allows in the artifact: index.html, assets/, the manifest with its icons and the service worker.
    expect(files.filter((file) => file !== "index.html" && !file.startsWith("assets/") && !PWA_FILES.includes(file))).toEqual([]);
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

  it("is an installable web app: a valid manifest and icons at the root, linked with relative paths", { timeout: 60_000 }, async () => {
    await built();
    const files = filesUnder(outDir);
    for (const file of PWA_FILES) expect(files, file).toContain(file);
    const manifest = JSON.parse(readFileSync(join(outDir, "manifest.webmanifest"), "utf8")) as {
      name?: string; short_name?: string; display?: string; start_url?: string; scope?: string; background_color?: string; theme_color?: string;
      icons?: { src: string; sizes: string; type: string }[];
    };
    expect(manifest.name).toBeTruthy();
    expect(manifest.short_name).toBeTruthy();
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("./");
    expect(manifest.scope).toBe("./");
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/);
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/);
    const icons = manifest.icons ?? [];
    expect(icons.map(({ sizes }) => sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    for (const { src, sizes, type } of icons) {
      expect(src).toMatch(/^\.\/[^/]+\.png$/);
      expect(type).toBe("image/png");
      const bytes = readFileSync(join(outDir, src));
      expect(bytes.subarray(1, 4).toString()).toBe("PNG");
      expect(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`).toBe(sizes);
    }
    const html = readFileSync(join(outDir, "index.html"), "utf8");
    expect(html).toContain('<link rel="manifest" href="./manifest.webmanifest"');
    expect(html).toContain('rel="apple-touch-icon" href="./apple-touch-icon.png"');
    expect(readFileSync(join(outDir, "assets", readdirSync(join(outDir, "assets")).find((f) => f.endsWith(".css")) ?? ""), "utf8")).toContain("#14171f");
  });

  it("has a service worker at the root that precaches the app shell, and no model weights, data or lazy chunks", { timeout: 60_000 }, async () => {
    await built();
    const code = readFileSync(join(outDir, "service-worker.js"), "utf8");
    const precache = JSON.parse(/^const PRECACHE=(\[.*?\]);/.exec(code)?.[1] ?? "null") as string[] | null;
    const files = filesUnder(outDir);
    expect(precache).not.toBeNull();
    expect(precache).toContain("index.html");
    for (const file of precache ?? []) {
      expect(file, file).toMatch(/^(?:index\.html|assets\/[^/]+\.(?:js|css))$/);
      expect(files, file).toContain(file);
    }
    expect(precache?.some((file) => /^assets\/index-[^/]+\.js$/.test(file))).toBe(true);
    expect(precache?.some((file) => /^assets\/index-[^/]+\.css$/.test(file))).toBe(true);
    // The browser model's runtime and weights, and the chunks that load on demand, stay out of the shell.
    expect(precache?.filter((file) => /wasm|onnx|ort-|embedding|pdf|\.map$/.test(file))).toEqual([]);
    // Relative paths only, so that it works under the Pages subpath.
    expect(code).not.toMatch(/PRECACHE=\[[^\]]*"\//);
    expect(code).toMatch(/const CACHE="job-radar-shell-[0-9a-f]{16}"/);

    // Run the built worker: taking over removes an older shell, never the downloaded embedding model.
    const deleted: string[] = [];
    const listeners = new Map<string, (event: unknown) => void>();
    const names = ["job-radar-shell-0000000000000000", "job-radar-browser-model", /const CACHE="([^"]+)"/.exec(code)?.[1] ?? ""];
    const scope = {
      addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
      caches: { keys: async () => names, delete: async (name: string) => deleted.push(name) > 0 },
    };
    new Function("self", code)(scope);
    let work: Promise<unknown> | undefined;
    listeners.get("activate")?.({ waitUntil: (promise: Promise<unknown>) => { work = promise; } });
    await work;
    expect(deleted).toEqual(["job-radar-shell-0000000000000000"]);
    // The page and the worker never reach for a foreign address.
    expect(code).not.toMatch(/https?:\/\//);
  });

  it("sets no policy in the development server, where a freely chosen AI endpoint must work", async () => {
    const server = await createServer({ root: appRoot, configFile: join(appRoot, "vite.config.ts"), logLevel: "silent", server: { middlewareMode: true } });
    try {
      const html = await server.transformIndexHtml("/index.html", readFileSync(join(appRoot, "index.html"), "utf8"));
      expect(html).not.toContain("Content-Security-Policy");
      expect(html).not.toContain("manifest.webmanifest");
      expect(html).not.toContain("service-worker");
    } finally {
      await server.close();
    }
  });
});

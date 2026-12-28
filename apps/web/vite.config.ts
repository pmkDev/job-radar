import { fileURLToPath } from "node:url";
import { createServer, defaultClientConditions, defaultServerConditions, defineConfig, type Plugin } from "vite";

/** Where index.html says that the policy goes. */
const PLACEHOLDER = "<!-- policy:build -->";

/** The conditions workspace packages resolve with: their TypeScript sources through "job-radar-source". */
const conditions = ["job-radar-source", ...defaultClientConditions];

/**
 * The policy for the sources of the app. It is TypeScript that imports the workspace packages, so a short-lived Vite
 * server loads it the way the app loads its modules (packages from their sources, not from a build that may be
 * missing or stale).
 */
async function policyFromSources(proxyUrl: string | undefined): Promise<string> {
  const server = await createServer({
    root: fileURLToPath(new URL(".", import.meta.url)),
    configFile: false,
    logLevel: "silent",
    appType: "custom",
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    ssr: { noExternal: [/^@job-radar\//], resolve: { conditions: ["job-radar-source", ...defaultServerConditions] } },
  });
  try {
    const policy = await server.ssrLoadModule(fileURLToPath(new URL("./src/content-security-policy.ts", import.meta.url)));
    const sources = await server.ssrLoadModule("@job-radar/sources");
    return (policy as typeof import("./src/content-security-policy.js")).contentSecurityPolicy({
      plugins: (sources as typeof import("@job-radar/sources")).defaultPlugins,
      proxyUrl,
    });
  } finally {
    await server.close();
  }
}

/**
 * Puts the Content Security Policy into the built page as a `<meta>` tag (a static host such as GitHub Pages sets no
 * headers). It is derived from the sources and the AI adapters (see `src/content-security-policy.ts`) and from the
 * proxy address of the build. The development server gets none: the local web app has to reach any AI endpoint a
 * person chooses, which a policy fixed at build time cannot admit.
 */
function contentSecurityPolicy(): Plugin {
  let proxyUrl: string | undefined;
  return {
    name: "job-radar-content-security-policy",
    apply: "build",
    configResolved(config) {
      proxyUrl = config.env.VITE_JOB_RADAR_PROXY_URL;
    },
    transformIndexHtml: {
      // Before Vite adds the page's scripts, so that the policy comes first, right after the charset (which has to be early in the file).
      order: "pre",
      async handler(html) {
        const content = await policyFromSources(proxyUrl);
        const tag = `<meta http-equiv="Content-Security-Policy" content="${content.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}" />`;
        return html.replace(PLACEHOLDER, tag);
      },
    },
  };
}

/**
 * Links the web app manifest, the Apple touch icon and the browser bar colours (one per colour scheme, matching
 * `--page` in `src/color-schemes.css`) into the built page. The files themselves are in `public/`. The development
 * server and the claude.ai artifact use the plain `index.html`, so they get none of it.
 */
function webAppManifest(): Plugin {
  return {
    name: "job-radar-web-app-manifest",
    apply: "build",
    transformIndexHtml: () => [
      { tag: "link", attrs: { rel: "manifest", href: "./manifest.webmanifest" }, injectTo: "head" },
      { tag: "link", attrs: { rel: "apple-touch-icon", href: "./apple-touch-icon.png" }, injectTo: "head" },
      { tag: "meta", attrs: { name: "theme-color", content: "#faf9f5", media: "(prefers-color-scheme: light)" }, injectTo: "head" },
      { tag: "meta", attrs: { name: "theme-color", content: "#14171f", media: "(prefers-color-scheme: dark)" }, injectTo: "head" },
    ],
  };
}

/**
 * The ONNX runtime of the embedding model carries a second WebAssembly build (the 27 MB asyncify one) that it names by
 * default. The embedding worker names the build it uses (see `src/browser-embedding.worker.ts`), so the default is never
 * loaded and is left out of the Pages output.
 */
function dropUnusedRuntimeBuild(): Plugin {
  return {
    name: "job-radar-drop-unused-runtime-build",
    apply: "build",
    generateBundle(_options, bundle) {
      for (const name of Object.keys(bundle)) if (/ort-wasm-simd-threaded\.asyncify-[^/]*\.wasm$/.test(name)) delete bundle[name];
    },
  };
}

/**
 * Builds the web app as static files. Workspace packages resolve to their TypeScript sources through
 * the "job-radar-source" export condition, so the app needs no package build first. Asset paths are
 * relative (`base: "./"`), so the build works from any folder, for example a GitHub Pages subpath.
 */
export default defineConfig({
  base: "./",
  resolve: { conditions },
  // The embedding worker carries the runtime in its own chunk, so it is an ES module.
  worker: {
    format: "es",
    rolldownOptions: {
      output: {
        // The runtime's WebAssembly loader is a module of the ONNX runtime; it is served as a .js file, a name every static host gives a script type.
        assetFileNames: (asset) => (asset.names.some((name) => name.endsWith(".mjs")) ? "assets/[name]-[hash].js" : "assets/[name]-[hash][extname]"),
      },
    },
  },
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  plugins: [contentSecurityPolicy(), webAppManifest(), dropUnusedRuntimeBuild()],
});

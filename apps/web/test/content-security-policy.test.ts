import { BROWSER_MODEL, OLLAMA_ENDPOINT, OPENAI_ENDPOINT, BROWSER_MODEL_ORIGINS, browserModelFileUrl, FIXED_AI_ORIGINS, type SourcePlugin, type Transport } from "@job-radar/core";
import { defaultPlugins } from "@job-radar/sources";
import { describe, expect, it } from "vitest";
import { AI_KEY_PROVIDERS, aiKeyTester } from "../src/ai-keys.js";
import { contentSecurityPolicy } from "../src/content-security-policy.js";
import { isProxied } from "../src/proxy.js";
import { runsInBrowser } from "../src/radar.js";

const PROXY = "https://proxy.example.invalid";

/** The sources of a directive as the policy lists them. */
function directive(policy: string, name: string): string[] | undefined {
  const entry = policy.split(";").map((part) => part.trim().split(/\s+/)).find(([key]) => key === name);
  return entry?.slice(1);
}

/** Whether a source list admits an address: an exact origin, or `https://*.suffix` for any host under the suffix. */
function admits(sources: readonly string[], address: string): boolean {
  const url = new URL(address);
  return sources.some((source) => {
    const wildcard = /^(https?:)\/\/\*\.(.+)$/.exec(source);
    if (wildcard) return url.protocol === wildcard[1] && url.hostname.endsWith(`.${wildcard[2]}`);
    return source === url.origin;
  });
}

/** Every address the source's plugin calls for a company on its board, in the shape the requests have. */
function addressesOf(plugin: SourcePlugin): string[] {
  const credentials = Object.fromEntries(plugin.credentials.map(({ id }) => [id, "placeholder"]));
  const config = { companies: [{ slug: "acme" }], searchTerms: ["engineer"], credentials };
  const listing = plugin.requests(config).flatMap(({ url, fallbacks = [] }) => [url, ...fallbacks]);
  const job = { id: `${plugin.id}:1`, source: plugin.id, company: "Acme", title: "Engineer", locations: [], workModel: "unknown" as const, remote: false, url: "https://acme.example.invalid/1", board: "acme" };
  return [...listing, ...(plugin.descriptionRequest ? [plugin.descriptionRequest(job, config).url] : [])];
}

/** The addresses the AI adapters call, recorded by running the key test of each provider. */
async function aiAddresses(): Promise<string[]> {
  const sent: string[] = [];
  const transport: Transport = async (request) => {
    sent.push(request.url);
    return { status: 500, text: "", headers: {}, bytes: 0 };
  };
  for (const provider of AI_KEY_PROVIDERS) await aiKeyTester(transport)(provider, "placeholder-key");
  return sent;
}

describe("content security policy", () => {
  const policy = contentSecurityPolicy({ plugins: defaultPlugins });
  const connect = directive(policy, "connect-src") ?? [];

  it("allows scripts from the page itself only", () => {
    expect(directive(policy, "script-src")).toEqual(["'self'"]);
    expect(directive(policy, "default-src")).toEqual(["'none'"]);
    expect(policy).not.toMatch(/unsafe-|\bhttps?:(?!\/\/)|\*(?!\.)/);
  });

  it("admits every address a source that runs in the browser calls", () => {
    const browserPlugins = defaultPlugins.filter(runsInBrowser);
    expect(browserPlugins.length).toBeGreaterThan(5);
    for (const plugin of browserPlugins) {
      for (const address of addressesOf(plugin)) expect(admits(connect, address), `${plugin.id}: ${address}`).toBe(true);
    }
  });

  it("admits every address an AI adapter calls, Ollama on its default port included", async () => {
    const addresses = await aiAddresses();
    expect(addresses.length).toBe(AI_KEY_PROVIDERS.length);
    expect(addresses).toContain("http://localhost:11434/v1/chat/completions");
    for (const address of addresses) expect(admits(connect, address), address).toBe(true);
  });

  it("admits every address of the pinned browser model files, redirect hosts included", () => {
    expect(BROWSER_MODEL.files.length).toBeGreaterThan(0);
    for (const file of BROWSER_MODEL.files) expect(admits(connect, browserModelFileUrl(file)), file.path).toBe(true);
    for (const origin of BROWSER_MODEL_ORIGINS) expect(admits(connect, origin), origin).toBe(true);
  });

  it("gained only the model hosts for the browser model: connect-src is the sources, the AI providers and the model, and nothing more", () => {
    const sources = defaultPlugins.filter(runsInBrowser).flatMap(addressesOf);
    const others = connect.filter((source) => !BROWSER_MODEL_ORIGINS.includes(source));
    for (const source of others) expect([...sources, ...FIXED_AI_ORIGINS].some((address) => admits([source], address)), source).toBe(true);
    expect(connect.filter((source) => BROWSER_MODEL_ORIGINS.includes(source))).toEqual([...BROWSER_MODEL_ORIGINS]);
    expect(connect.filter((source) => source.includes("huggingface") || source.includes("hf.co"))).toEqual([...BROWSER_MODEL_ORIGINS]);
  });

  it("admits nothing else: every connect source belongs to a source, an AI adapter or the browser model", async () => {
    const reachable = [...defaultPlugins.filter(runsInBrowser).flatMap(addressesOf), ...(await aiAddresses()), ...BROWSER_MODEL.files.map((file) => browserModelFileUrl(file)), ...BROWSER_MODEL_ORIGINS];
    expect(connect.length).toBeGreaterThan(0);
    for (const source of connect) expect(reachable.some((address) => admits([source], address)), source).toBe(true);
  });

  it("leaves out a source the browser cannot call", () => {
    const blocked = defaultPlugins.filter((plugin) => !runsInBrowser(plugin));
    expect(blocked.length).toBeGreaterThan(0);
    for (const plugin of blocked) for (const address of addressesOf(plugin)) expect(admits(connect, address), `${plugin.id}: ${address}`).toBe(false);
  });

  it("admits the proxy, and not the host it forwards, when the build names one", () => {
    const proxied = contentSecurityPolicy({ plugins: defaultPlugins, proxyUrl: `${PROXY}/` });
    const sources = directive(proxied, "connect-src") ?? [];
    expect(sources).toContain(PROXY);
    for (const plugin of defaultPlugins.filter(isProxied)) for (const address of addressesOf(plugin)) expect(admits(sources, address)).toBe(false);
  });

  it("ignores a proxy address the app itself would not use", () => {
    expect(contentSecurityPolicy({ plugins: defaultPlugins, proxyUrl: "http://proxy.example.invalid" })).toBe(policy);
    expect(contentSecurityPolicy({ plugins: defaultPlugins, proxyUrl: undefined })).toBe(policy);
  });

  it("admits the page's own origin for a proxy path, and no other host", () => {
    const same = contentSecurityPolicy({ plugins: defaultPlugins, proxyUrl: "/proxy" });
    expect(directive(same, "connect-src")).toContain("'self'");
    expect((directive(same, "connect-src") ?? []).filter((source) => source !== "'self'")).toEqual(connect);
    for (const value of ["//evil.example.invalid/proxy", "/proxy?a=1", "/proxy#x", "/../proxy", "proxy", "/a\\b"]) {
      expect(contentSecurityPolicy({ plugins: defaultPlugins, proxyUrl: value }), value).toBe(policy);
    }
  });

  it("stays the same without AI endpoints of the build, whether none, an empty list or only fixed ones are given", () => {
    expect(contentSecurityPolicy({ plugins: defaultPlugins, aiEndpoints: [] })).toBe(policy);
    expect(contentSecurityPolicy({ plugins: defaultPlugins, aiEndpoints: [OPENAI_ENDPOINT, OLLAMA_ENDPOINT] })).toBe(policy);
  });

  it("adds the origin of each AI endpoint of the build, once, and nothing else", () => {
    const extended = contentSecurityPolicy({ plugins: defaultPlugins, aiEndpoints: ["https://llm.example.invalid/v1", "https://llm.example.invalid/other", "http://localhost:8000/v1"] });
    const sources = directive(extended, "connect-src") ?? [];
    expect(sources.filter((source) => source === "https://llm.example.invalid")).toHaveLength(1);
    expect(sources).toContain("http://localhost:8000");
    expect(sources.length).toBe(connect.length + 2);
  });
});

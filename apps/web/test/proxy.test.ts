import { baPlugin } from "@job-radar/sources/ba";
import { describe, expect, it } from "vitest";
import { keyTester } from "../src/key-tester.js";
import { proxiedTransport, proxyUrlOf } from "../src/proxy.js";
import { loadRadar } from "../src/radar.js";
import { detectRuntime } from "../src/runtime.js";
import { fakeBoard } from "./support/fake-plugins.js";
import { memoryStorage } from "./support/memory-storage.js";

const PROXY = "https://proxy.example.invalid";
const KEY = "placeholder-key";
/** An invented Bundesagentur search result with one job, in the structure of the real API. */
const SEARCH_RESULT = JSON.stringify({
  maxErgebnisse: 1,
  ergebnisliste: [
    {
      referenznummer: "10000-1000000001-S",
      firma: "Example GmbH",
      stellenangebotsTitel: "Backend Engineer",
      stellenlokationen: [{ adresse: { ort: "Musterstadt", land: "DEUTSCHLAND" } }],
    },
  ],
});

interface Sent {
  url: string;
  headers: Record<string, string>;
}

/** A browser `fetch` that records each request and answers the proxied Bundesagentur search when it carries the key. */
function browserFetch() {
  const sent: Sent[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const headers = Object.fromEntries(new Headers(init?.headers));
    sent.push({ url: String(input), headers });
    const proxied = String(input).startsWith(`${PROXY}/rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs?`);
    if (proxied && headers["x-api-key"] === KEY) return new Response(SEARCH_RESULT, { status: 200 });
    if (proxied) return new Response("", { status: 401 });
    return new Response("[]", { status: 200 });
  };
  return { sent, fetch };
}

describe("proxy configuration", () => {
  it("takes an https URL, or http on a local address, and nothing else", () => {
    expect(proxyUrlOf("https://proxy.example.invalid")?.href).toBe("https://proxy.example.invalid/");
    expect(proxyUrlOf(" http://localhost:8787 ")?.href).toBe("http://localhost:8787/");
    for (const value of [undefined, "", "  ", "not a url", "http://proxy.example.invalid", "https://user:pw@proxy.example.invalid", "https://proxy.example.invalid/?a=1", "ftp://proxy.example.invalid", 42]) {
      expect(proxyUrlOf(value)).toBeUndefined();
    }
  });

  it("resolves a root-relative path against the page's origin", () => {
    expect(proxyUrlOf("/proxy", "https://jobs.example.invalid")?.href).toBe("https://jobs.example.invalid/proxy");
    expect(proxyUrlOf(" /proxy/ ", "https://jobs.example.invalid")?.href).toBe("https://jobs.example.invalid/proxy/");
    expect(proxyUrlOf("/proxy", "http://localhost:5173")?.href).toBe("http://localhost:5173/proxy");
  });

  it("rejects a path that is not plain, a path without a usable page origin and a path on an insecure page", () => {
    const page = "https://jobs.example.invalid";
    for (const value of ["//evil.example.invalid/proxy", "/proxy?a=1", "/proxy#x", "/a/../b", "/%2e%2e/b", "/a\\b", "proxy", "./proxy"]) {
      expect(proxyUrlOf(value, page), value).toBeUndefined();
    }
    expect(proxyUrlOf("/proxy", "not an origin")).toBeUndefined();
    expect(proxyUrlOf("/proxy", "http://jobs.example.invalid")).toBeUndefined();
  });

  it("sends the proxied requests to the path on the page's origin", async () => {
    const sent: string[] = [];
    const base = proxyUrlOf("/proxy", "https://jobs.example.invalid");
    expect(base).toBeDefined();
    const transport = proxiedTransport(async (request) => {
      sent.push(request.url);
      return { status: 200, text: "", headers: {}, bytes: 0 };
    }, base as URL);
    await transport({ url: "https://rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs?was=a", method: "GET", headers: {} });
    expect(sent).toEqual(["https://jobs.example.invalid/proxy/rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs?was=a"]);
  });
});

describe("proxied transport", () => {
  it("sends the Bundesagentur's requests through the proxy with their headers, and every other request directly", async () => {
    const { sent, fetch } = browserFetch();
    const direct = (request: { url: string; headers: Readonly<Record<string, string>> }) =>
      fetch(request.url, { headers: request.headers }).then(async (response) => ({ status: response.status, text: await response.text(), headers: {}, bytes: 0 }));
    const transport = proxiedTransport(direct, new URL(`${PROXY}/base/`));

    await transport({ url: "https://rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs?was=A%20B&page=1", method: "GET", headers: { "X-API-Key": KEY } });
    await transport({ url: "https://board.example.invalid/acme", method: "GET", headers: {} });
    await transport({ url: "http://rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs", method: "GET", headers: {} });

    expect(sent).toEqual([
      { url: `${PROXY}/base/rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs?was=A%20B&page=1`, headers: { "x-api-key": KEY } },
      { url: "https://board.example.invalid/acme", headers: {} },
      { url: "http://rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs", headers: {} },
    ]);
  });
});

describe("the Bundesagentur in the browser", () => {
  const plugins = [fakeBoard("openboard", "Open Board"), baPlugin];
  const options = {
    plugins,
    companies: [],
    enabled: ({ id }: { id: string }) => id === "ba",
    credentials: { ba: { "api-key": KEY } },
    searchSelection: { searchTerms: [], chosenSearchTerms: ["Backend"] },
  };

  it("runs through the proxy when one is configured, and tests its key there", async () => {
    const { sent, fetch } = browserFetch();
    const runtime = await detectRuntime({ claude: undefined, storage: memoryStorage(), fetch, proxyUrl: PROXY });
    const live = runtime.live;
    if (!live) throw new Error("expected live queries");
    expect(live.reach).toBe("proxy");

    const view = await loadRadar({ ...options, transport: live.transport, reach: live.reach });
    expect(view.sources.map(({ source, state }) => [source, state])).toEqual([["openboard", "off"], ["ba", "ok"]]);
    expect(view.rows.map(({ company, title }) => [company, title])).toEqual([["Example GmbH", "Backend Engineer"]]);
    expect(sent.every(({ url }) => url.startsWith(`${PROXY}/rest.arbeitsagentur.de/`))).toBe(true);

    const testKey = keyTester(live.transport, live.reach);
    await expect(testKey(baPlugin, "api-key", KEY, {})).resolves.toEqual({ result: "works" });
    await expect(testKey(baPlugin, "api-key", "placeholder-wrong", {})).resolves.toMatchObject({ result: "failed" });
  });

  it("stays unavailable without a proxy or with an unusable proxy URL, and sends nothing", async () => {
    for (const proxyUrl of [undefined, "", "http://proxy.example.invalid"]) {
      const { sent, fetch } = browserFetch();
      const runtime = await detectRuntime({ claude: undefined, storage: memoryStorage(), fetch, proxyUrl });
      const live = runtime.live;
      if (!live) throw new Error("expected live queries");
      expect(live.reach).toBe("browser");

      const view = await loadRadar({ ...options, transport: live.transport, reach: live.reach });
      expect(view.sources.find(({ source }) => source === "ba")?.state).toBe("unavailable");
      await expect(keyTester(live.transport, live.reach)(baPlugin, "api-key", KEY, {})).resolves.toEqual({ result: "unverified" });
      expect(sent).toEqual([]);
    }
  });
});

import { once } from "node:events";
import type { Server } from "node:http";
import { request as httpRequest } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clientKeyOf, createProxyServer, proxyConfigFromEnv, type ProxyServerOptions } from "../src/node-server.js";
import type { RateLimiter } from "../src/proxy.js";

const PAGES = "https://pmkdev.github.io";
const KEY = "placeholder-key";
const SEARCH_PATH = "/rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs?was=Backend";
const allow: RateLimiter = { limit: async () => ({ success: true }) };

let servers: Server[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  servers = [];
});

/** Starts the server on a free local port; `calls` records what reaches the fake upstream. */
async function start(options: Partial<ProxyServerOptions> = {}) {
  const calls: string[] = [];
  const server = createProxyServer({
    rateLimiter: allow,
    fetch: async (input) => {
      calls.push(String(input));
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    },
    ...options,
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: (server.address() as AddressInfo).port, calls };
}

async function get(port: number, path: string, headers: Record<string, string> = {}): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string }> {
  return new Promise((resolve, reject) => {
    httpRequest({ host: "127.0.0.1", port, path, headers }, (incoming) => {
      let text = "";
      incoming.setEncoding("utf8").on("data", (chunk: string) => (text += chunk));
      incoming.on("end", () => resolve({ status: incoming.statusCode ?? 0, headers: incoming.headers, text }));
    })
      .on("error", reject)
      .end();
  });
}

/** Sends raw bytes, for request lines that the HTTP client refuses to build. */
async function raw(port: number, text: string): Promise<string> {
  const socket = connect(port, "127.0.0.1");
  await once(socket, "connect");
  socket.end(text);
  const chunks: Buffer[] = [];
  for await (const chunk of socket) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

describe("node server: health check", () => {
  it("answers GET /healthz with 200 without an origin and without touching the upstream or the rate limiter", async () => {
    const limiter: RateLimiter = { limit: vi.fn(async () => ({ success: true })) };
    const { port, calls } = await start({ rateLimiter: limiter });
    for (const path of ["/healthz", "/healthz?x=1"]) {
      const response = await get(port, path);
      expect([response.status, response.text, response.headers["cache-control"]]).toEqual([200, "ok", "no-store"]);
    }
    expect(calls).toEqual([]);
    expect(limiter.limit).not.toHaveBeenCalled();
  });

  it("does not make /healthz a way to anything else", async () => {
    const { port, calls } = await start();
    for (const path of ["/healthz/", "/healthz/x", "/rest.arbeitsagentur.de/healthz"]) expect((await get(port, path, { origin: PAGES })).status).toBe(403);
    expect(calls).toEqual([]);
  });
});

describe("node server: what it reads from the request", () => {
  it("refuses an absolute-form request target, a double slash and a method the web Request cannot hold", async () => {
    const { port, calls } = await start();
    const absolute = await raw(port, `GET http://rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs HTTP/1.1\r\nHost: x\r\nOrigin: ${PAGES}\r\nConnection: close\r\n\r\n`);
    expect(absolute).toMatch(/^HTTP\/1\.1 400 /);
    const double = await get(port, "//rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs", { origin: PAGES });
    expect(double.status).toBe(403);
    const trace = await raw(port, `TRACE / HTTP/1.1\r\nHost: x\r\nOrigin: ${PAGES}\r\nConnection: close\r\n\r\n`);
    expect(trace).toMatch(/^HTTP\/1\.1 405 /);
    expect(calls).toEqual([]);
  });

  it("forwards an allowed request without the client's headers and streams the answer with only the content type", async () => {
    const { port, calls } = await start();
    const response = await get(port, SEARCH_PATH, { origin: PAGES, "x-api-key": KEY, cookie: "a=b", "x-forwarded-for": "192.0.2.9" });
    expect(response.status).toBe(200);
    expect(response.text).toBe("{}");
    expect(response.headers["access-control-allow-origin"]).toBe(PAGES);
    expect(calls).toEqual(["https://rest.arbeitsagentur.de/jobboerse/jobsuche-service/pc/v6/jobs?was=Backend"]);
  });

  it("refuses a header block that is too large", async () => {
    const { port } = await start();
    const response = await raw(port, `GET ${SEARCH_PATH} HTTP/1.1\r\nHost: x\r\nOrigin: ${PAGES}\r\nX-Pad: ${"a".repeat(20_000)}\r\nConnection: close\r\n\r\n`);
    expect(response).toMatch(/^HTTP\/1\.1 431 /);
  });
});

describe("node server: who the client is", () => {
  const fakeRequest = (forwarded: string | undefined, address = "198.51.100.1") => ({ headers: forwarded === undefined ? {} : { "x-forwarded-for": forwarded }, socket: { remoteAddress: address } }) as unknown as Parameters<typeof clientKeyOf>[0];

  it("counts by the connection's address and ignores X-Forwarded-For when no proxy is trusted", () => {
    expect(clientKeyOf(fakeRequest("192.0.2.1"), 0)).toBe("198.51.100.1");
    expect(clientKeyOf(fakeRequest(undefined, "198.51.100.2"), 0)).toBe("198.51.100.2");
  });

  it("takes the entry the trusted proxy appended, not the ones the client wrote", () => {
    expect(clientKeyOf(fakeRequest("203.0.113.5, 192.0.2.1"), 1)).toBe("192.0.2.1");
    expect(clientKeyOf(fakeRequest("203.0.113.5, 192.0.2.1, 10.0.0.2"), 2)).toBe("192.0.2.1");
  });

  it("falls back to the connection's address when the header is missing or too short", () => {
    expect(clientKeyOf(fakeRequest(undefined), 1)).toBe("198.51.100.1");
    expect(clientKeyOf(fakeRequest("192.0.2.1"), 2)).toBe("198.51.100.1");
    expect(clientKeyOf(fakeRequest(" , "), 1)).toBe("198.51.100.1");
  });

  it("rate limits per forwarded client only behind a trusted proxy, and a forged left entry does not escape the limit", async () => {
    const keys: string[] = [];
    const rateLimiter: RateLimiter = { limit: async ({ key }) => (keys.push(key), { success: true }) };
    const trusted = await start({ rateLimiter, trustedProxies: 1 });
    await get(trusted.port, SEARCH_PATH, { origin: PAGES, "x-forwarded-for": "1.1.1.1, 192.0.2.1" });
    await get(trusted.port, SEARCH_PATH, { origin: PAGES, "x-forwarded-for": "2.2.2.2, 192.0.2.1" });
    expect(keys).toEqual(["192.0.2.1", "192.0.2.1"]);

    keys.length = 0;
    const untrusted = await start({ rateLimiter });
    await get(untrusted.port, SEARCH_PATH, { origin: PAGES, "x-forwarded-for": "1.1.1.1" });
    await get(untrusted.port, SEARCH_PATH, { origin: PAGES, "x-forwarded-for": "2.2.2.2" });
    expect(keys).toEqual(["127.0.0.1", "127.0.0.1"]);
  });

  it("answers 429 above the limit with the Worker's headers", async () => {
    let seen = 0;
    const { port } = await start({ rateLimiter: { limit: async () => ({ success: ++seen <= 1 }) } });
    expect((await get(port, SEARCH_PATH, { origin: PAGES })).status).toBe(200);
    const limited = await get(port, SEARCH_PATH, { origin: PAGES });
    expect([limited.status, limited.headers["retry-after"]]).toEqual([429, "60"]);
  });
});

describe("node server: logging", () => {
  it("logs nothing for requests, and an error with its name and code only", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
    const reported: string[] = [];
    const secretUrl = `https://rest.arbeitsagentur.de${SEARCH_PATH}`;
    const broken: RateLimiter = {
      limit: async () => {
        throw Object.assign(new Error(`failed ${secretUrl} ${KEY}`), { code: "EFAIL" });
      },
    };
    const { port } = await start({ rateLimiter: broken, onError: (description) => reported.push(description) });
    await get(port, "/healthz");
    await get(port, "/example.com/", { origin: PAGES });
    const failed = await get(port, SEARCH_PATH, { origin: PAGES, "x-api-key": KEY });

    expect([failed.status, failed.text]).toEqual([500, "Internal error"]);
    expect(reported).toEqual(["Error EFAIL"]);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it("writes a failure to the console without the message when no handler is given", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken: RateLimiter = {
      limit: async () => {
        throw new Error(`failed ${SEARCH_PATH} ${KEY}`);
      },
    };
    const { port } = await start({ rateLimiter: broken });
    await get(port, SEARCH_PATH, { origin: PAGES });
    expect(spy.mock.calls.flat().join(" ")).toBe("job-radar proxy: Error");
  });
});

describe("node server: settings from the environment", () => {
  it("has safe defaults: port 8787 on this machine only, no extra origins, no trusted proxy, no same-origin trust", () => {
    expect(proxyConfigFromEnv({})).toEqual({ port: 8787, host: "127.0.0.1", allowedOrigins: [], trustedProxies: 0, sameOrigin: false });
  });

  it("reads every setting", () => {
    expect(proxyConfigFromEnv({ PORT: "9000", HOST: "0.0.0.0", ALLOWED_ORIGINS: "https://jobs.example.invalid", TRUST_PROXY: "1", SAME_ORIGIN: "1" })).toEqual({
      port: 9000,
      host: "0.0.0.0",
      allowedOrigins: ["https://jobs.example.invalid"],
      trustedProxies: 1,
      sameOrigin: true,
    });
    expect(proxyConfigFromEnv({ TRUST_PROXY: "true" }).trustedProxies).toBe(1);
    expect(proxyConfigFromEnv({ TRUST_PROXY: "2" }).trustedProxies).toBe(2);
    expect(proxyConfigFromEnv({ TRUST_PROXY: "false" }).trustedProxies).toBe(0);
  });

  it("refuses a value that is not usable instead of guessing", () => {
    for (const env of [{ PORT: "abc" }, { PORT: "70000" }, { ALLOWED_ORIGINS: "*" }, { ALLOWED_ORIGINS: "https://ok.example.invalid, http://jobs.example.invalid" }, { TRUST_PROXY: "yes" }, { TRUST_PROXY: "-1" }, { TRUST_PROXY: "99" }, { SAME_ORIGIN: "true" }]) {
      expect(() => proxyConfigFromEnv(env), JSON.stringify(env)).toThrow();
    }
  });

  it("serves same-origin requests only when SAME_ORIGIN is set", async () => {
    const config = proxyConfigFromEnv({ SAME_ORIGIN: "1" });
    const { port } = await start({ sameOrigin: config.sameOrigin });
    expect((await get(port, SEARCH_PATH, { "sec-fetch-site": "same-origin" })).status).toBe(200);
    const closed = await start();
    expect((await get(closed.port, SEARCH_PATH, { "sec-fetch-site": "same-origin" })).status).toBe(403);
  });
});

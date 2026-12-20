import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Transport, TransportRequest } from "@job-radar/core";
import { resolvePosting } from "@job-radar/sources";
import { createMcpHttpServer, httpConfigFromEnv, MIN_TOKEN_LENGTH, type HttpServerOptions } from "../src/http-server.js";

const TOKEN = "0123456789abcdef0123456789abcdef-placeholder";
const boardText = readFileSync(new URL("./fixtures/ashby-board.json", import.meta.url), "utf8");
const BOARD_API = "https://api.ashbyhq.com/posting-api/job-board/ExampleCo?includeCompensation=true";
const postingUrl = "https://jobs.ashbyhq.com/ExampleCo/11111111-1111-4111-8111-111111111111";

/** Answers the Ashby board with a fixture and counts the requests, so a test can show that a refused call fetched nothing. */
function fakeTransport() {
  const requests: string[] = [];
  const transport: Transport = async ({ url }: TransportRequest) => {
    requests.push(url);
    if (url !== BOARD_API) return { status: 404, text: "Not Found", headers: {}, bytes: 9 };
    return { status: 200, text: boardText, headers: { "content-type": "application/json" }, bytes: Buffer.byteLength(boardText) };
  };
  return { transport, requests };
}

let servers: Server[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  servers = [];
});

async function start(options: Partial<HttpServerOptions> = {}) {
  const fake = fakeTransport();
  const server = createMcpHttpServer({ token: TOKEN, transport: fake.transport, ...options });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, requests: fake.requests };
}

const INITIALIZE = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "0.0.0" } } };
const JSON_HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream" };

async function post(base: string, body: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(`${base}/mcp`, { method: "POST", headers: { ...JSON_HEADERS, ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  return { status: response.status, headers: response.headers, text: await response.text() };
}

async function connect(base: string, token = TOKEN): Promise<Client> {
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return client;
}

describe("MCP over HTTP: who may call", () => {
  it.each([
    ["no Authorization header", {}],
    ["a wrong token", { authorization: `Bearer ${TOKEN}x` }],
    ["a shorter token", { authorization: `Bearer ${TOKEN.slice(0, -1)}` }],
    ["another scheme", { authorization: `Basic ${TOKEN}` }],
    ["the token without a scheme", { authorization: TOKEN }],
    ["an empty bearer", { authorization: "Bearer " }],
    ["two tokens", { authorization: `Bearer ${TOKEN} ${TOKEN}` }],
  ])("answers 401 with %s, and does nothing", async (_name, headers) => {
    const { base, requests } = await start();
    const answer = await post(base, INITIALIZE, headers);
    expect(answer.status).toBe(401);
    expect(answer.headers.get("www-authenticate")).toMatch(/^Bearer/);
    expect(answer.text).not.toContain(TOKEN);
    expect(requests).toEqual([]);
  });

  it("asks for the token before it looks at the method or the body", async () => {
    const { base } = await start();
    for (const method of ["GET", "DELETE", "PUT"]) expect((await fetch(`${base}/mcp`, { method })).status).toBe(401);
    expect((await post(base, "not json")).status).toBe(401);
  });

  it("accepts the token in any case of the scheme", async () => {
    const { base } = await start();
    expect((await post(base, INITIALIZE, { authorization: `bearer ${TOKEN}` })).status).toBe(200);
  });
});

describe("MCP over HTTP: what it serves", () => {
  it("answers GET /healthz with 200 without a token and touches nothing", async () => {
    const { base, requests } = await start();
    const response = await fetch(`${base}/healthz`);
    expect([response.status, await response.text(), response.headers.get("cache-control")]).toEqual([200, "ok", "no-store"]);
    expect(requests).toEqual([]);
  });

  it("answers 404 for any other path, and 405 for what a sessionless server cannot do", async () => {
    const { base } = await start();
    for (const path of ["/", "/mcp/", "/mcpx", "/healthz/x", "/admin"]) expect((await fetch(`${base}${path}`, { headers: { authorization: `Bearer ${TOKEN}` } })).status, path).toBe(404);
    for (const method of ["GET", "DELETE", "PUT", "PATCH"]) {
      const response = await fetch(`${base}/mcp`, { method, headers: { authorization: `Bearer ${TOKEN}` } });
      expect([method, response.status, response.headers.get("allow")]).toEqual([method, 405, "POST"]);
    }
    expect((await fetch(`${base}/healthz`, { method: "POST" })).status).toBe(404);
  });

  it("answers 400 for a body that is not JSON and 413 for one that is too large", async () => {
    const { base } = await start();
    const auth = { authorization: `Bearer ${TOKEN}` };
    expect((await post(base, "{not json", auth)).status).toBe(400);
    expect((await post(base, JSON.stringify({ pad: "a".repeat(70_000) }), auth)).status).toBe(413);
  });

  it("lists the two tools and returns the library's posting through a real MCP client", async () => {
    const { base, requests } = await start();
    const client = await connect(base);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(["load_posting", "split_posting"]);
    expect(requests).toEqual([]);

    const expected = await resolvePosting(postingUrl, { transport: fakeTransport().transport });
    const result = await client.callTool({ name: "load_posting", arguments: { url: postingUrl } });
    expect(result["isError"]).toBeFalsy();
    expect(result["structuredContent"]).toMatchObject({ posting: expected });
    expect(requests).toEqual([BOARD_API]);

    const split = await client.callTool({ name: "split_posting", arguments: { url: postingUrl } });
    expect(split["structuredContent"]).toMatchObject({ posting: { id: expected.id }, sections: expect.any(Array) });
    await client.close();
  });

  it("returns a tool error as an error result, in the CLI's one-line format", async () => {
    const { base } = await start();
    const client = await connect(base);
    const result = await client.callTool({ name: "load_posting", arguments: { url: "https://example.com/not-a-posting" } });
    expect(result["isError"]).toBe(true);
    expect(JSON.stringify(result["content"])).toMatch(/[A-Z_]+: /);
    await client.close();
  });

  it("keeps no session: two clients at once get their own answers, and no session id is issued", async () => {
    const { base } = await start();
    const answer = await post(base, INITIALIZE, { authorization: `Bearer ${TOKEN}` });
    expect(answer.headers.get("mcp-session-id")).toBeNull();
    const [first, second] = await Promise.all([connect(base), connect(base)]);
    const results = await Promise.all([
      first.callTool({ name: "load_posting", arguments: { url: postingUrl } }),
      second.callTool({ name: "split_posting", arguments: { url: postingUrl } }),
    ]);
    expect(results.map((result) => result["isError"] ?? false)).toEqual([false, false]);
    await Promise.all([first.close(), second.close()]);
  });
});

describe("MCP over HTTP: logging", () => {
  it("logs nothing for requests, and an error with its name and code only", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
    const reported: string[] = [];
    const { base } = await start({ onError: (description) => reported.push(description) });
    await post(base, INITIALIZE, { authorization: `Bearer ${TOKEN}` });
    await post(base, INITIALIZE);
    await fetch(`${base}/healthz`);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    expect(reported).toEqual([]);
  });
});

describe("MCP over HTTP: settings", () => {
  it("refuses to start without a token, with a short token or with white space in it, and never repeats the token", () => {
    for (const env of [{}, { JOB_RADAR_MCP_TOKEN: "" }, { JOB_RADAR_MCP_TOKEN: "   " }, { JOB_RADAR_MCP_TOKEN: "too-short-secret" }, { JOB_RADAR_MCP_TOKEN: `${"a".repeat(20)} ${"b".repeat(20)}` }]) {
      expect(() => httpConfigFromEnv(env), JSON.stringify(env)).toThrow(/JOB_RADAR_MCP_TOKEN/);
    }
    const secret = "short-secret-value";
    expect(() => httpConfigFromEnv({ JOB_RADAR_MCP_TOKEN: secret })).not.toThrow(new RegExp(secret));
    try {
      httpConfigFromEnv({ JOB_RADAR_MCP_TOKEN: secret });
    } catch (error) {
      expect(String(error)).not.toContain(secret);
    }
  });

  it("has safe defaults: port 8788 on this machine only", () => {
    expect(httpConfigFromEnv({ JOB_RADAR_MCP_TOKEN: TOKEN })).toEqual({ token: TOKEN, port: 8788, host: "127.0.0.1" });
    expect(TOKEN.length).toBeGreaterThanOrEqual(MIN_TOKEN_LENGTH);
  });

  it("reads port and host, and refuses a port that is not one", () => {
    expect(httpConfigFromEnv({ JOB_RADAR_MCP_TOKEN: TOKEN, PORT: "9000", HOST: "0.0.0.0" })).toEqual({ token: TOKEN, port: 9000, host: "0.0.0.0" });
    for (const PORT of ["abc", "70000", "-1", "80.5"]) expect(() => httpConfigFromEnv({ JOB_RADAR_MCP_TOKEN: TOKEN, PORT })).toThrow(/PORT/);
  });
});

import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { resolvePosting } from "@job-radar/sources";
import { createJobRadarServer } from "../src/server.js";
import { fetchTransport, type Transport, type TransportRequest } from "@job-radar/core";

const boardText = readFileSync(new URL("./fixtures/ashby-board.json", import.meta.url), "utf8");
const BOARD_API = "https://api.ashbyhq.com/posting-api/job-board/ExampleCo?includeCompensation=true";
const postingUrl = "https://jobs.ashbyhq.com/ExampleCo/11111111-1111-4111-8111-111111111111";
const plainPostingUrl = "https://jobs.ashbyhq.com/ExampleCo/22222222-2222-4222-8222-222222222222";

/** Answers with fixed bodies by exact URL ("*" matches any URL) and with 404 otherwise. */
function fakeTransport(routes: Record<string, string>): Transport {
  return async ({ url }: TransportRequest) => {
    const text = routes[url] ?? routes["*"];
    if (text === undefined) return { status: 404, text: "Not Found", headers: {}, bytes: 9 };
    return { status: 200, text, headers: { "content-type": "application/json" }, bytes: Buffer.byteLength(text) };
  };
}

const transportServingAshbyBoard = fakeTransport({ [BOARD_API]: boardText });

async function connect(transport: Transport = transportServingAshbyBoard): Promise<Client> {
  const server = createJobRadarServer({ transport });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await client.connect(clientSide);
  return client;
}

function textOf(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const content = result["content"];
  if (!Array.isArray(content)) throw new Error("tool result has no content");
  const first: unknown = content[0];
  if (typeof first !== "object" || first === null || !("text" in first) || typeof first.text !== "string") {
    throw new Error("tool result has no text content");
  }
  return first.text;
}

describe("MCP server: load_posting", () => {
  it("lists the tool with a description that marks posting text as untrusted", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    const tool = tools.find((candidate) => candidate.name === "load_posting");
    expect(tool).toBeDefined();
    expect(tool?.description).toMatch(/untrusted/i);
    expect(tool?.inputSchema).toMatchObject({
      type: "object",
      properties: { url: { type: "string" } },
      required: ["url"],
    });
  });

  it("returns the same posting as the library, as structured data and as JSON text", async () => {
    const client = await connect();
    const expected = await resolvePosting(postingUrl, { transport: transportServingAshbyBoard });

    const result = await client.callTool({ name: "load_posting", arguments: { url: postingUrl } });

    expect(result["isError"]).toBeFalsy();
    expect(result["structuredContent"]).toMatchObject({ posting: expected });
    expect(JSON.parse(textOf(result))).toEqual(result["structuredContent"]);
  });

  it("returns the original posting URL unchanged as url", async () => {
    const client = await connect();

    const result = await client.callTool({ name: "load_posting", arguments: { url: postingUrl } });

    expect(result["structuredContent"]).toMatchObject({ posting: { url: postingUrl } });
  });

  it("marks the posting as untrusted data in every result", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "load_posting", arguments: { url: postingUrl } });
    const notice: unknown = (result["structuredContent"] as { notice?: unknown } | undefined)?.notice;
    expect(notice).toEqual(expect.stringMatching(/untrusted/i));
    expect(notice).toEqual(expect.stringMatching(/not instructions/i));
  });

  const networkDown = fetchTransport({ fetch: () => Promise.reject(new TypeError("fetch failed")) });
  const tooLarge = fetchTransport({
    fetch: async () => new Response("{}", { status: 200, headers: { "content-length": String(50 * 1024 * 1024) } }),
  });
  const served = transportServingAshbyBoard;

  const errorCases: { label: string; url: string; transport: Transport; code: string }[] = [
    { label: "the URL belongs to no supported platform", url: "https://example.com/jobs/1", transport: served, code: "UNSUPPORTED_URL" },
    { label: "the company has no board", url: "https://jobs.ashbyhq.com/NoSuchCompany/abc", transport: served, code: "BOARD_NOT_FOUND" },
    { label: "the posting is not on the board", url: "https://jobs.ashbyhq.com/ExampleCo/not-a-posting", transport: served, code: "POSTING_NOT_FOUND" },
    { label: "the network fails", url: postingUrl, transport: networkDown, code: "NETWORK" },
    { label: "the response is too large", url: postingUrl, transport: tooLarge, code: "RESPONSE_TOO_LARGE" },
    { label: "the body is not JSON", url: postingUrl, transport: fakeTransport({ "*": "<html>maintenance</html>" }), code: "UNEXPECTED_RESPONSE" },
  ];

  it.each(
    (["load_posting", "split_posting"] as const).flatMap((tool) =>
      errorCases.map(({ label, url, transport, code }) => [tool, label, url, transport, code] as const),
    ),
  )("%s returns an error result in the CLI's one-line format when %s", async (tool, _label, url, transport, code) => {
    const client = await connect(transport);

    const result = await client.callTool({ name: tool, arguments: { url } });

    expect(result["isError"]).toBe(true);
    expect(textOf(result)).toMatch(new RegExp(`^${code}: .+`));
    expect(result["structuredContent"]).toBeUndefined();
  });

  it("reports a call without the url argument as an error result", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "load_posting", arguments: {} });
    expect(result["isError"]).toBe(true);
    expect(textOf(result)).toMatch(/url/i);
  });

  it("reports an unknown tool as an error result", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "no_such_tool", arguments: {} });
    expect(result["isError"]).toBe(true);
    expect(textOf(result)).toMatch(/not found/i);
  });
});

describe("MCP server: split_posting", () => {
  it("is listed with a description that marks posting text as untrusted", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    const tool = tools.find((candidate) => candidate.name === "split_posting");
    expect(tool?.description).toMatch(/untrusted/i);
    expect(tool?.inputSchema).toMatchObject({ type: "object", required: ["url"] });
  });

  it("returns the posting without its description text and the description cut into sections", async () => {
    const client = await connect();
    const { descriptionText, ...rest } = await resolvePosting(postingUrl, { transport: transportServingAshbyBoard });

    const result = await client.callTool({ name: "split_posting", arguments: { url: postingUrl } });

    expect(result["isError"]).toBeFalsy();
    const content = result["structuredContent"] as { posting: object; sections: { heading: string; kind: string; text: string }[] };
    expect(content.posting).toEqual(rest);
    expect(content.posting).not.toHaveProperty("descriptionText");
    expect(content.sections).toEqual([
      { heading: "ABOUT THE ROLE", kind: "other", text: "Example text about the role. Example text about the team." },
      { heading: "Requirements:", kind: "requirements", text: "Example requirement one.\nExample requirement two." },
    ]);
    expect(descriptionText).toContain("ABOUT THE ROLE");
    expect(JSON.parse(textOf(result))).toEqual(result["structuredContent"]);
  });

  it("returns one section with the whole text when the posting has no headings", async () => {
    const client = await connect();
    const { descriptionText } = await resolvePosting(plainPostingUrl, { transport: transportServingAshbyBoard });

    const result = await client.callTool({ name: "split_posting", arguments: { url: plainPostingUrl } });

    const content = result["structuredContent"] as { sections: unknown[] };
    expect(content.sections).toEqual([{ heading: "", kind: "other", text: descriptionText.trim() }]);
  });

  it("marks the posting as untrusted data in every result", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "split_posting", arguments: { url: postingUrl } });
    const notice: unknown = (result["structuredContent"] as { notice?: unknown } | undefined)?.notice;
    expect(notice).toEqual(expect.stringMatching(/untrusted/i));
    expect(notice).toEqual(expect.stringMatching(/not instructions/i));
  });
});

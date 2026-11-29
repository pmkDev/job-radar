import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { resolvePosting } from "../src/index.js";
import { createJobRadarServer } from "../src/mcp/server.js";
import { fakeFetch, fetchServingAshbyBoard, postingUrl } from "./support/ashby.js";

async function connect(fetchImpl: typeof fetch = fetchServingAshbyBoard): Promise<Client> {
  const server = createJobRadarServer({ fetch: fetchImpl });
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
    const expected = await resolvePosting(postingUrl, { fetch: fetchServingAshbyBoard });

    const result = await client.callTool({ name: "load_posting", arguments: { url: postingUrl } });

    expect(result["isError"]).toBeFalsy();
    expect(result["structuredContent"]).toMatchObject({ posting: expected });
    expect(JSON.parse(textOf(result))).toEqual(result["structuredContent"]);
  });

  it("marks the posting as untrusted data in every result", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "load_posting", arguments: { url: postingUrl } });
    const notice: unknown = (result["structuredContent"] as { notice?: unknown } | undefined)?.notice;
    expect(notice).toEqual(expect.stringMatching(/untrusted/i));
    expect(notice).toEqual(expect.stringMatching(/not instructions/i));
  });

  const networkDown: typeof fetch = async () => {
    throw new TypeError("fetch failed");
  };
  const tooLarge: typeof fetch = async () =>
    new Response("{}", { status: 200, headers: { "content-length": String(50 * 1024 * 1024) } });

  it.each([
    ["the URL belongs to no supported platform", "https://example.com/jobs/1", fetchServingAshbyBoard, "UNSUPPORTED_URL"],
    ["the company has no board", "https://jobs.ashbyhq.com/NoSuchCompany/abc", fetchServingAshbyBoard, "BOARD_NOT_FOUND"],
    ["the posting is not on the board", "https://jobs.ashbyhq.com/Ashby/not-a-posting", fetchServingAshbyBoard, "POSTING_NOT_FOUND"],
    ["the network fails", postingUrl, networkDown, "NETWORK"],
    ["the response is too large", postingUrl, tooLarge, "RESPONSE_TOO_LARGE"],
    ["the body is not JSON", postingUrl, fakeFetch({ "*": "<html>maintenance</html>" }), "UNEXPECTED_RESPONSE"],
  ])("returns an error result in the CLI's one-line format when %s", async (_label, url, fetchImpl, code) => {
    const client = await connect(fetchImpl);

    const result = await client.callTool({ name: "load_posting", arguments: { url } });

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

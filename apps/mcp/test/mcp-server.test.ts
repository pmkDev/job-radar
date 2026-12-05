import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { resolvePosting } from "@job-radar/sources";
import { createJobRadarServer } from "../src/server.js";
import { fakeFetch, fetchServingAshbyBoard, postingUrl } from "../../../packages/sources/test/support/ashby.js";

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

  const errorCases: { label: string; url: string; fetchImpl: typeof fetch; code: string }[] = [
    { label: "the URL belongs to no supported platform", url: "https://example.com/jobs/1", fetchImpl: fetchServingAshbyBoard, code: "UNSUPPORTED_URL" },
    { label: "the company has no board", url: "https://jobs.ashbyhq.com/NoSuchCompany/abc", fetchImpl: fetchServingAshbyBoard, code: "BOARD_NOT_FOUND" },
    { label: "the posting is not on the board", url: "https://jobs.ashbyhq.com/Ashby/not-a-posting", fetchImpl: fetchServingAshbyBoard, code: "POSTING_NOT_FOUND" },
    { label: "the network fails", url: postingUrl, fetchImpl: networkDown, code: "NETWORK" },
    { label: "the response is too large", url: postingUrl, fetchImpl: tooLarge, code: "RESPONSE_TOO_LARGE" },
    { label: "the body is not JSON", url: postingUrl, fetchImpl: fakeFetch({ "*": "<html>maintenance</html>" }), code: "UNEXPECTED_RESPONSE" },
  ];

  it.each(
    (["load_posting", "split_posting"] as const).flatMap((tool) =>
      errorCases.map(({ label, url, fetchImpl, code }) => [tool, label, url, fetchImpl, code] as const),
    ),
  )("%s returns an error result in the CLI's one-line format when %s", async (tool, _label, url, fetchImpl, code) => {
    const client = await connect(fetchImpl);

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
  const postingWithoutHeadings = "https://jobs.ashbyhq.com/Ashby/7d8ec4fe-50aa-4d7e-9eec-db7b2d14bcbd";

  it("is listed with a description that marks posting text as untrusted", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    const tool = tools.find((candidate) => candidate.name === "split_posting");
    expect(tool?.description).toMatch(/untrusted/i);
    expect(tool?.inputSchema).toMatchObject({ type: "object", required: ["url"] });
  });

  it("returns the posting without its description text and the description cut into sections", async () => {
    const client = await connect();
    const { descriptionText, ...rest } = await resolvePosting(postingUrl, { fetch: fetchServingAshbyBoard });

    const result = await client.callTool({ name: "split_posting", arguments: { url: postingUrl } });

    expect(result["isError"]).toBeFalsy();
    const content = result["structuredContent"] as { posting: object; sections: { heading: string; kind: string; text: string }[] };
    expect(content.posting).toEqual(rest);
    expect(content.posting).not.toHaveProperty("descriptionText");
    expect(content.sections[0]).toMatchObject({ heading: "ROLE OVERVIEW", kind: "other" });
    expect(content.sections.map(({ text }) => text).join(" ").replace(/\s+/g, " ")).toBe(
      descriptionText.replace("ROLE OVERVIEW", "").replace(/\s+/g, " ").trim(),
    );
    expect(JSON.parse(textOf(result))).toEqual(result["structuredContent"]);
  });

  it("returns one section with the whole text when the posting has no headings", async () => {
    const client = await connect();
    const { descriptionText } = await resolvePosting(postingWithoutHeadings, { fetch: fetchServingAshbyBoard });

    const result = await client.callTool({ name: "split_posting", arguments: { url: postingWithoutHeadings } });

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

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { JobRadarError, SECTION_KINDS, splitSections } from "@job-radar/core";
import { resolvePosting } from "@job-radar/sources";
import { UNTRUSTED_TEXT_NOTICE } from "./notice.js";

export interface ServerOptions {
  /** Replaces the global `fetch`, so tests can run without a network. */
  fetch?: typeof fetch;
}

const postingShape = z.object({
  title: z.string(),
  company: z.string(),
  location: z.string(),
  descriptionText: z.string(),
  compensation: z.object({ summary: z.string() }).optional(),
  postingUrl: z.string(),
  applyUrl: z.string(),
  source: z.string(),
});

const sectionShape = z.object({
  heading: z.string().describe("Empty for text before the first heading"),
  kind: z.enum(SECTION_KINDS).describe("A guess from the heading alone; decide for yourself"),
  text: z.string(),
});

const urlInput = { url: z.string().describe("URL of a job posting, as copied from the browser") };
const READ_ONLY = { readOnlyHint: true, openWorldHint: true };

type ToolResult =
  | { content: { type: "text"; text: string }[]; structuredContent: Record<string, unknown> }
  | { content: { type: "text"; text: string }[]; isError: true };

/** Runs `load`, returning its data as structured content and JSON text, or the error as one line. */
async function toResult(load: () => Promise<Record<string, unknown>>): Promise<ToolResult> {
  try {
    const structuredContent = { notice: UNTRUSTED_TEXT_NOTICE, ...(await load()) };
    return { content: [{ type: "text", text: JSON.stringify(structuredContent, null, 2) }], structuredContent };
  } catch (error) {
    if (error instanceof JobRadarError) {
      return { content: [{ type: "text", text: `${error.code}: ${error.message}` }], isError: true };
    }
    throw error;
  }
}

/** An MCP server that gives an assistant read access to job postings by URL. */
export function createJobRadarServer(options: ServerOptions = {}): McpServer {
  const server = new McpServer({ name: "job-radar", version: "0.0.0" });
  const load = (url: string) => resolvePosting(url, options.fetch ? { fetch: options.fetch } : {});

  server.registerTool(
    "load_posting",
    {
      description:
        "Loads a job posting from its URL (Ashby postings today) and returns it in one normalized " +
        `format: title, company, location, description text, salary band if published, links. ${UNTRUSTED_TEXT_NOTICE}`,
      inputSchema: urlInput,
      outputSchema: { notice: z.string(), posting: postingShape },
      annotations: READ_ONLY,
    },
    ({ url }) => toResult(async () => ({ posting: await load(url) })),
  );

  server.registerTool(
    "split_posting",
    {
      description:
        "Loads a job posting from its URL like load_posting, but returns the description cut into " +
        "sections by their headings, each with a kind hint (must-have, nice-to-have, requirements, " +
        "responsibilities, benefits, about-company, other). The posting's metadata is returned " +
        `without the description text, which is in the sections. ${UNTRUSTED_TEXT_NOTICE}`,
      inputSchema: urlInput,
      outputSchema: {
        notice: z.string(),
        posting: postingShape.omit({ descriptionText: true }),
        sections: z.array(sectionShape),
      },
      annotations: READ_ONLY,
    },
    ({ url }) =>
      toResult(async () => {
        const { descriptionText, ...posting } = await load(url);
        return { posting, sections: splitSections(descriptionText) };
      }),
  );

  return server;
}

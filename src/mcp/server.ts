import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { JobRadarError, resolvePosting } from "../index.js";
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

const loadPostingOutput = { notice: z.string(), posting: postingShape };

/** An MCP server that gives an assistant read access to job postings by URL. */
export function createJobRadarServer(options: ServerOptions = {}): McpServer {
  const server = new McpServer({ name: "job-radar", version: "0.0.0" });

  server.registerTool(
    "load_posting",
    {
      description:
        "Loads a job posting from its URL (Ashby postings today) and returns it in one normalized " +
        `format: title, company, location, description text, salary band if published, links. ${UNTRUSTED_TEXT_NOTICE}`,
      inputSchema: { url: z.string().describe("URL of a job posting, as copied from the browser") },
      outputSchema: loadPostingOutput,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ url }) => {
      try {
        const posting = await resolvePosting(url, options.fetch ? { fetch: options.fetch } : {});
        const structuredContent = { notice: UNTRUSTED_TEXT_NOTICE, posting };
        return { content: [{ type: "text", text: JSON.stringify(structuredContent, null, 2) }], structuredContent };
      } catch (error) {
        if (error instanceof JobRadarError) {
          return { content: [{ type: "text", text: `${error.code}: ${error.message}` }], isError: true };
        }
        throw error;
      }
    },
  );

  return server;
}

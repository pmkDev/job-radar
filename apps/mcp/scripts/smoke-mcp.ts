import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";

/**
 * Starts the MCP server over stdio, calls both tools against the live API and prints the results.
 * Run locally: `npm run smoke:mcp -- <posting-url>`. Not part of `npm test` or CI.
 */
const url = process.argv[2];
if (!url || process.argv.length > 3) {
  process.stderr.write("usage: npm run smoke:mcp -- <posting-url>\n");
  process.exit(2);
}

const PROXY_VARIABLES = ["HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy"];
const FORWARDED_VARIABLES = [...PROXY_VARIABLES, "NODE_EXTRA_CA_CERTS"];

/**
 * The MCP SDK passes only a small allowlist of variables to the child, so proxy and CA settings are
 * forwarded explicitly. Node's `fetch` only honours proxy variables with `NODE_USE_ENV_PROXY=1`,
 * which needs Node 22.21 or newer; older 22.x releases ignore the proxy and fail with NETWORK.
 */
function serverEnvironment(): Record<string, string> {
  const env = getDefaultEnvironment();
  for (const name of FORWARDED_VARIABLES) {
    const value = process.env[name];
    if (value) env[name] = value;
  }
  if (PROXY_VARIABLES.some((name) => process.env[name])) env["NODE_USE_ENV_PROXY"] = "1";
  return env;
}

const root = fileURLToPath(new URL("..", import.meta.url));
const transport = new StdioClientTransport({
  command: process.execPath,
  // Resolve the workspace packages to their TypeScript sources, as `npm run mcp` does.
  args: ["--conditions=job-radar-source", "--import", "tsx", "src/mcp.ts"],
  cwd: root,
  env: serverEnvironment(),
  stderr: "inherit",
});
const client = new Client({ name: "job-radar-smoke", version: "0.0.0" });
await client.connect(transport);

let failed = false;

function resultText(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const first: unknown = Array.isArray(result["content"]) ? result["content"][0] : undefined;
  return typeof first === "object" && first !== null && "text" in first ? String(first.text) : "";
}

try {
  const { tools } = await client.listTools();
  process.stdout.write(`tools: ${tools.map((tool) => tool.name).join(", ")}\n`);

  for (const name of ["load_posting", "split_posting"]) {
    const result = await client.callTool({ name, arguments: { url } });
    process.stdout.write(`\n== ${name}\n`);
    if (result["isError"]) {
      failed = true;
      process.stdout.write(`ERROR ${resultText(result)}\n`);
      continue;
    }
    const content = result["structuredContent"] as {
      posting: { id: string; title: string; company: string; locations: string[]; descriptionText?: string; compensation?: string };
      sections?: { heading: string; kind: string; text: string }[];
    };
    const { posting, sections } = content;
    process.stdout.write(`${posting.id} | ${posting.title} | ${posting.company} | ${posting.locations.join("; ")}\n`);
    if (posting.compensation) process.stdout.write(`salary: ${posting.compensation}\n`);
    if (posting.descriptionText !== undefined) process.stdout.write(`description: ${posting.descriptionText.length} chars\n`);
    for (const { heading, kind, text } of sections ?? []) {
      process.stdout.write(`  ${kind.padEnd(16)} ${String(text.length).padStart(5)} chars  ${heading || "(before the first heading)"}\n`);
    }
  }
} finally {
  await client.close();
}
process.exitCode = failed ? 1 : 0;

import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createJobRadarServer, type ServerOptions } from "./server.js";

/** The shortest token the server accepts: 32 characters, such as `openssl rand -hex 32` gives (64). */
export const MIN_TOKEN_LENGTH = 32;

/** The largest request body the server reads: a tool call is a URL, so this is generous. */
const MAX_BODY_BYTES = 64 * 1024;

export interface HttpServerOptions extends ServerOptions {
  /** The bearer token every request to `/mcp` has to carry. */
  token: string;
  /** Called with a failure of the server itself: the error's name and code only, never a message that could hold a URL or the token. Defaults to `console.error`. */
  onError?: (description: string) => void;
}

/** The settings of the HTTP server, read from the environment. */
export interface HttpConfig {
  token: string;
  port: number;
  host: string;
}

/**
 * Reads `JOB_RADAR_MCP_TOKEN` (required, at least 32 characters), `PORT` (default 8788) and `HOST` (default 127.0.0.1;
 * a container sets 0.0.0.0). Without a usable token this throws, so the server never starts open. The error never
 * contains the token.
 */
export function httpConfigFromEnv(env: Readonly<Record<string, string | undefined>>): HttpConfig {
  const token = (env["JOB_RADAR_MCP_TOKEN"] ?? "").trim();
  if (token === "") throw new Error("JOB_RADAR_MCP_TOKEN is not set; the HTTP server refuses to start without a token (for example: openssl rand -hex 32)");
  if (token.length < MIN_TOKEN_LENGTH) throw new Error(`JOB_RADAR_MCP_TOKEN is too short; use at least ${MIN_TOKEN_LENGTH} characters (for example: openssl rand -hex 32)`);
  if (/\s/.test(token)) throw new Error("JOB_RADAR_MCP_TOKEN must not contain white space");
  const port = env["PORT"] === undefined || env["PORT"] === "" ? 8788 : Number(env["PORT"]);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error("PORT must be a port number");
  return { token, port, host: env["HOST"] || "127.0.0.1" };
}

const digest = (value: string): Buffer => createHash("sha256").update(value).digest();

/** Whether the request carries `Authorization: Bearer <token>`. Compared in constant time, on digests of equal length. */
function authorized(request: IncomingMessage, token: string): boolean {
  const match = /^Bearer ([^\s]+)$/i.exec(request.headers.authorization ?? "");
  return match !== null && timingSafeEqual(digest(match[1] ?? ""), digest(token));
}

/** What an error is called in the log: its name and code, never its message. */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return "unknown error";
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? `${error.name} ${code}` : error.name;
}

function json(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers }).end(JSON.stringify(body));
}

const rpcError = (code: number, message: string) => ({ jsonrpc: "2.0", error: { code, message }, id: null });

/** The request body as JSON; `undefined` when it is too large, `null` when it is not JSON. */
async function readJson(request: IncomingMessage): Promise<unknown | undefined | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) return undefined;
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    return null;
  }
}

/**
 * The MCP server over HTTP (Streamable HTTP, `POST /mcp`), with the same two tools as the stdio server. Every request
 * needs `Authorization: Bearer <token>`; `GET /healthz` needs none and touches nothing. The server keeps no session: each
 * request gets its own MCP server and transport, so nothing is shared between callers and a restart loses nothing.
 * Requests are not logged. TLS is the job of the reverse proxy in front; the token is sent in a header.
 */
export function createMcpHttpServer(options: HttpServerOptions): Server {
  const report = options.onError ?? ((description: string) => console.error(`job-radar mcp: ${description}`));

  async function serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const path = (request.url ?? "/").split("?", 1)[0];
    if (path === "/healthz" && request.method === "GET") return void response.writeHead(200, { "content-type": "text/plain", "cache-control": "no-store" }).end("ok");
    if (path !== "/mcp") return json(response, 404, rpcError(-32000, "Not found"));
    if (!authorized(request, options.token)) return json(response, 401, rpcError(-32001, "Unauthorized"), { "www-authenticate": 'Bearer realm="job-radar"' });
    // Without sessions there is no stream to open (GET) and none to close (DELETE).
    if (request.method !== "POST") return json(response, 405, rpcError(-32000, "Method not allowed"), { allow: "POST" });

    const body = await readJson(request);
    if (body === undefined) return json(response, 413, rpcError(-32000, "Request too large"));
    if (body === null) return json(response, 400, rpcError(-32700, "Parse error"));

    const server = createJobRadarServer(options.transport ? { transport: options.transport } : {});
    // No session id generator: the transport is stateless.
    const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
    response.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(request, response, body);
  }

  return createServer({ maxHeaderSize: 8192 }, (request, response) => {
    serve(request, response).catch((error: unknown) => {
      report(describe(error));
      if (response.headersSent) response.destroy();
      else json(response, 500, rpcError(-32603, "Internal error"));
    });
  });
}

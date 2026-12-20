import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { handleProxyRequest, type ProxyEnv, type ProxyOptions } from "../src/proxy.js";
import { createProxyServer } from "../src/node-server.js";

/** What a test needs of a runtime: send one request, get the answer. */
export interface Runtime {
  name: "worker" | "node";
  /** The request header that names the client for the rate limit in this runtime. */
  clientHeader: string;
  handle(request: Request, env: ProxyEnv, options?: ProxyOptions): Promise<Response>;
}

/** The Worker's handler, called directly. */
export const workerRuntime: Runtime = {
  name: "worker",
  clientHeader: "cf-connecting-ip",
  handle: (request, env, options = {}) => handleProxyRequest(request, env, options),
};

/**
 * The Node server on a real local port, called over HTTP. The rate limiter of the environment is the server's, and
 * one trusted proxy is set so that `X-Forwarded-For` names the client, as `cf-connecting-ip` does for the Worker.
 */
export const nodeRuntime: Runtime = {
  name: "node",
  clientHeader: "x-forwarded-for",
  async handle(request, env, options = {}) {
    const rateLimiter = env.RATE_LIMITER ?? { limit: async () => ({ success: true }) };
    const server = createProxyServer({
      rateLimiter,
      trustedProxies: 1,
      allowedOrigins: options.allowedOrigins ?? [],
      ...(env.ALLOWED_ORIGINS ? { allowedOrigins: [...(options.allowedOrigins ?? []), ...env.ALLOWED_ORIGINS.split(",").map((entry) => entry.trim())] } : {}),
      ...(options.sameOrigin ? { sameOrigin: true } : {}),
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      return await over(server.address() as AddressInfo, request);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  },
};

/** Sends the request's method, path, query and headers to the local server and returns its answer. */
function over({ port }: AddressInfo, request: Request): Promise<Response> {
  const url = new URL(request.url);
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest({ host: "127.0.0.1", port, method: request.method, path: `${url.pathname}${url.search}`, headers: Object.fromEntries(request.headers) }, (incoming) => {
      const chunks: Buffer[] = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.on("end", () => {
        const headers = new Headers();
        for (const [name, value] of Object.entries(incoming.headers)) for (const single of [value ?? []].flat()) headers.append(name, single);
        const body = Buffer.concat(chunks);
        resolve(new Response(body.length > 0 ? body : null, { status: incoming.statusCode ?? 0, headers }));
      });
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}

export const runtimes: readonly Runtime[] = [workerRuntime, nodeRuntime];

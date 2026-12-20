import { createProxyServer, proxyConfigFromEnv } from "./node-server.js";
import { memoryRateLimiter } from "./rate-limiter.js";

/**
 * The Node entry of the proxy (`node dist/node.js`): the same handler as the Worker, behind a reverse proxy that ends
 * TLS. Settings come from the environment (see `proxyConfigFromEnv`); nothing is read from disk and nothing is logged
 * about requests.
 */
let config;
try {
  config = proxyConfigFromEnv(process.env);
} catch (error) {
  console.error(`job-radar proxy: ${error instanceof Error ? error.message : "invalid settings"}`);
  process.exit(1);
}

const { port, host, ...rest } = config;
const server = createProxyServer({ ...rest, rateLimiter: memoryRateLimiter() });
server.listen(port, host, () => console.log(`job-radar proxy listening on ${host}:${port}`));

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 5_000).unref();
  });
}

import { JobRadarError } from "@job-radar/core";
import { envFilePath, loadEnvFile } from "@job-radar/core/node";
import { createMcpHttpServer, httpConfigFromEnv } from "./http-server.js";

/**
 * The MCP server over HTTP (`node dist/mcp-http.js`), for a client that is not on this machine, such as n8n, behind a
 * reverse proxy that ends TLS. It needs `JOB_RADAR_MCP_TOKEN` and refuses to start without it.
 */

// Keys saved by `job-radar setup` reach the server as environment variables; variables that are already set win.
try {
  loadEnvFile(envFilePath(process.env, ".job-radar"));
} catch (error) {
  if (!(error instanceof JobRadarError)) throw error;
  process.stderr.write(`${error.code}: ${error.message}\n`);
  process.exit(2);
}

let config;
try {
  config = httpConfigFromEnv(process.env);
} catch (error) {
  process.stderr.write(`job-radar mcp: ${error instanceof Error ? error.message : "invalid settings"}\n`);
  process.exit(2);
}

const server = createMcpHttpServer({ token: config.token });
server.listen(config.port, config.host, () => process.stdout.write(`job-radar mcp listening on ${config.host}:${config.port}\n`));

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 5_000).unref();
  });
}

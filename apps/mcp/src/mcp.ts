import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { JobRadarError } from "@job-radar/core";
import { envFilePath, loadEnvFile } from "@job-radar/core/node";
import { createJobRadarServer } from "./server.js";

// Keys saved by `job-radar setup` reach the server as environment variables; variables that are already set win.
// The default file is `.job-radar/.env` in the working directory; JOB_RADAR_ENV_FILE names another one.
try {
  loadEnvFile(envFilePath(process.env, ".job-radar"));
} catch (error) {
  if (!(error instanceof JobRadarError)) throw error;
  process.stderr.write(`${error.code}: ${error.message}\n`);
  process.exit(2);
}

// stdout carries the protocol; anything else must go to stderr.
await createJobRadarServer().connect(new StdioServerTransport());

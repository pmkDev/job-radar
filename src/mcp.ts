import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createJobRadarServer } from "./mcp/server.js";

// stdout carries the protocol; anything else must go to stderr.
await createJobRadarServer().connect(new StdioServerTransport());

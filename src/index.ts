#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { VERSION, redactErrors } from "./api.js";
import { createServer } from "./server.js";

const HELP = `next-bus-mcp ${VERSION}

MCP server for Next-Bus UK live bus times and timetables (https://next-bus.uk).

Usage:
  next-bus-mcp            Run over stdio (default, for local MCP clients)
  next-bus-mcp --http     Run as a Streamable HTTP server on PORT (default 3038)
  next-bus-mcp --version  Print the version
  next-bus-mcp --help     Show this help

Environment:
  PORT              HTTP port when using --http (default 3038)
  HOST              HTTP bind host (default 127.0.0.1)
  NEXTBUS_BASE_URL  API base URL (default https://next-bus.uk)
`;

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(HELP);
    return;
  }
  if (args.includes("--version") || args.includes("-v")) {
    process.stdout.write(VERSION + "\n");
    return;
  }
  if (args.includes("--http")) {
    const { startHttpServer } = await import("./http.js");
    startHttpServer();
    return;
  }

  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`next-bus-mcp ${VERSION} running on stdio`);
}

main().catch((err) => {
  console.error("next-bus-mcp failed to start:", redactErrors(err instanceof Error ? err.message : String(err)));
  process.exit(1);
});

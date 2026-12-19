import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

console.log("Running stdio-test.mjs...");

const transport = new StdioClientTransport({
  command: "node",
  args: ["dist/index.js"],
  stderr: "pipe",
});

const client = new Client({ name: "stdio-test-client", version: "1.0.0" });
await client.connect(transport);

try {
  const { tools } = await client.listTools();
  const names = tools.map((t) => t.name).sort();
  assert.deepEqual(names, [
    "get_fares_and_disruptions",
    "get_live_departures",
    "get_route_details",
    "get_stop_info",
    "get_timetable",
    "plan_bus_journey",
    "search_stops",
  ]);
  for (const t of tools) {
    assert.equal(t.annotations?.readOnlyHint, true, `${t.name} must be readOnlyHint=true`);
    assert.equal(t.annotations?.destructiveHint, false, `${t.name} must be destructiveHint=false`);
  }
  console.log("  PASS: stdio listTools returned all 7 read-only tools");

  // Invalid ATCO code should return an isError tool response cleanly
  const bad = await client.callTool({ name: "get_stop_info", arguments: { atco: "../bad!" } });
  assert.equal(bad.isError, true);
  console.log("  PASS: invalid ATCO code cleanly returns isError=true");

  // search_stops with neither query nor coords should return isError cleanly
  const empty = await client.callTool({ name: "search_stops", arguments: {} });
  assert.equal(empty.isError, true);
  console.log("  PASS: empty search_stops cleanly returns isError=true");
} finally {
  await client.close();
}

console.log("stdio-test.mjs: 3 passed");

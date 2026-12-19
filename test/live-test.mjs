import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

console.log("Running live-test.mjs against https://next-bus.uk...");

const transport = new StdioClientTransport({
  command: "node",
  args: ["dist/index.js"],
  stderr: "pipe",
});

const client = new Client({ name: "live-test-client", version: "1.0.0" });
await client.connect(transport);

function parseToolJson(res) {
  assert.notEqual(res.isError, true, `Tool returned error: ${res.content?.[0]?.text}`);
  return JSON.parse(res.content[0].text);
}

try {
  // 1. Search stops by UK postcode
  const s1 = parseToolJson(
    await client.callTool({ name: "search_stops", arguments: { query: "SW1A 1AA", limit: 5 } })
  );
  assert.ok(s1.count > 0, "Expected at least 1 stop near SW1A 1AA");
  console.log(`  PASS: search_stops(SW1A 1AA) -> ${s1.count} stops (first: ${s1.stops[0].atcoCode} ${s1.stops[0].name})`);

  // 2. Search nearby stops by coordinates (Bristol)
  const s2 = parseToolJson(
    await client.callTool({ name: "search_stops", arguments: { lat: 51.4545, lon: -2.5879, limit: 5 } })
  );
  assert.ok(s2.count > 0, "Expected at least 1 stop near Bristol");
  console.log(`  PASS: search_stops(Bristol coords) -> ${s2.count} stops (first: ${s2.stops[0].atcoCode} ${s2.stops[0].name})`);

  // 3. Get stop info
  const info = parseToolJson(
    await client.callTool({ name: "get_stop_info", arguments: { atco: "490004555P" } })
  );
  assert.equal(info.stop.atcoCode, "490004555P");
  console.log(`  PASS: get_stop_info(490004555P) -> ${info.stop.name}`);

  // 4. Get live departures (London TfL)
  const deps = parseToolJson(
    await client.callTool({ name: "get_live_departures", arguments: { atco: "490004555P", limit: 5 } })
  );
  assert.ok(Array.isArray(deps.departures), "Expected departures array");
  console.log(`  PASS: get_live_departures(490004555P) -> ${deps.count} departures (first: route ${deps.departures[0]?.service} to ${deps.departures[0]?.destination}, ${deps.departures[0]?.status})`);

  // 5. Get timetable
  const tt = parseToolJson(
    await client.callTool({ name: "get_timetable", arguments: { atco: "490004555P" } })
  );
  assert.ok(tt.serviceCount > 0, "Expected scheduled services in timetable");
  console.log(`  PASS: get_timetable(490004555P) -> ${tt.serviceCount} services`);

  // 6. Get route details
  const rd = parseToolJson(
    await client.callTool({ name: "get_route_details", arguments: { route: "11", atco: "490004555P", limit: 10 } })
  );
  assert.ok(rd.stopCount > 0, "Expected stops on route 11");
  console.log(`  PASS: get_route_details(11) -> ${rd.stopCount} stops`);

  // 7. Get fares and disruptions
  const fd = parseToolJson(
    await client.callTool({ name: "get_fares_and_disruptions", arguments: { atco: "490004555P" } })
  );
  assert.ok(fd.fares && fd.disruptions, "Expected fares and disruptions payload");
  console.log("  PASS: get_fares_and_disruptions(490004555P) -> ok");
} finally {
  await client.close();
}

console.log("live-test.mjs: 7 passed");

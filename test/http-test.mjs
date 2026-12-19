import assert from "node:assert/strict";
process.env.NEXTBUS_NO_AUTOSTART = "1";
const { createHttpApp } = await import("../dist/http.js");

console.log("Running http-test.mjs...");

const app = createHttpApp({ rateLimitMax: 4, rateLimitWindowMs: 60_000 });
const server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});

const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

async function mcpPost(body) {
  return fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify(body),
  });
}

try {
  // 1. Health check
  const h = await fetch(`${base}/health`);
  assert.equal(h.status, 200);
  const hJson = await h.json();
  assert.equal(hJson.status, "ok");
  assert.equal(hJson.name, "next-bus-mcp");
  console.log("  PASS: GET /health returns 200 ok");

  // 2. GET /mcp and DELETE /mcp return 405
  const g = await fetch(`${base}/mcp`);
  assert.equal(g.status, 405);
  const d = await fetch(`${base}/mcp`, { method: "DELETE" });
  assert.equal(d.status, 405);
  console.log("  PASS: GET/DELETE /mcp return 405");

  // 3. POST /mcp initialize
  const initRes = await mcpPost({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "http-test", version: "1.0.0" },
    },
  });
  assert.equal(initRes.status, 200);
  const initJson = await initRes.json();
  assert.equal(initJson.result.serverInfo.name, "next-bus-mcp");
  console.log("  PASS: POST /mcp initialize returns 200");

  // 4. POST /mcp tools/list
  const listRes = await mcpPost({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  assert.equal(listJson.result.tools.length, 7);
  console.log("  PASS: POST /mcp tools/list returns all 7 tools");

  // 5. Rate limiter kicks in after 4 POST requests
  await mcpPost({ jsonrpc: "2.0", id: 3, method: "tools/list", params: {} });
  await mcpPost({ jsonrpc: "2.0", id: 4, method: "tools/list", params: {} });
  const limited = await mcpPost({ jsonrpc: "2.0", id: 5, method: "tools/list", params: {} });
  assert.equal(limited.status, 429);
  console.log("  PASS: Rate limiter enforces HTTP 429");
} finally {
  await new Promise((resolve) => server.close(resolve));
}

console.log("http-test.mjs: 5 passed");

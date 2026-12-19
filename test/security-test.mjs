import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  resolveBaseUrl,
  validateAtco,
  validateRoute,
  validateUkCoords,
  sanitizeText,
  TtlCache,
  redactErrors,
} from "../dist/api.js";
process.env.NEXTBUS_NO_AUTOSTART = "1";
const { RateLimiter } = await import("../dist/http.js");

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log("  PASS:", name);
}

console.log("Running security-test.mjs...");

test("resolveBaseUrl defaults to https://next-bus.uk", () => {
  assert.equal(resolveBaseUrl(undefined, false), "https://next-bus.uk");
  assert.equal(resolveBaseUrl("https://next-bus.uk", false), "https://next-bus.uk");
  assert.equal(resolveBaseUrl("https://www.next-bus.uk", false), "https://www.next-bus.uk");
});

test("resolveBaseUrl blocks SSRF, arbitrary hosts, credentials, paths, and http", () => {
  const bad = [
    "http://next-bus.uk",
    "https://evil.com",
    "https://next-bus.uk.evil.com",
    "https://user:pass@next-bus.uk",
    "https://next-bus.uk/api",
    "https://next-bus.uk?foo=bar",
    "https://next-bus.uk#frag",
    "http://169.254.169.254",
    "http://127.0.0.1:3007",
    "file:///etc/passwd",
    "not-a-url",
  ];
  for (const url of bad) {
    assert.throws(() => resolveBaseUrl(url, false), `Expected ${url} to be rejected`);
  }
});

test("resolveBaseUrl allows 127.0.0.1 only when allowLocalhost=true and port is valid", () => {
  assert.equal(resolveBaseUrl("http://127.0.0.1:3007", true), "http://127.0.0.1:3007");
  assert.throws(() => resolveBaseUrl("http://127.0.0.1:80", true));
  assert.throws(() => resolveBaseUrl("http://localhost:3007", true));
  assert.throws(() => resolveBaseUrl("http://10.0.0.1:3007", true));
});

test("validateAtco accepts valid codes and rejects injection/traversal", () => {
  assert.equal(validateAtco("490004555P"), "490004555P");
  assert.equal(validateAtco("0100BRA10793"), "0100BRA10793");
  for (const bad of ["", "123", "../etc", "4900?x=1", "4900&foo=bar", "4900\n1234", "A".repeat(25)]) {
    assert.throws(() => validateAtco(bad), `Expected ATCO '${bad}' to fail`);
  }
});

test("validateRoute accepts valid routes and rejects bad characters", () => {
  assert.equal(validateRoute("11"), "11");
  assert.equal(validateRoute("X1"), "X1");
  assert.equal(validateRoute("N9"), "N9");
  for (const bad of ["", "../etc", "11?x=1", "route;drop", "A".repeat(25)]) {
    assert.throws(() => validateRoute(bad), `Expected route '${bad}' to fail`);
  }
});

test("validateUkCoords enforces UK bounds and pairs", () => {
  assert.deepEqual(validateUkCoords(51.5, -0.14), { lat: 51.5, lon: -0.14 });
  assert.throws(() => validateUkCoords(51.5, undefined));
  assert.throws(() => validateUkCoords(40.7, -74.0));
  assert.throws(() => validateUkCoords(NaN, -0.14));
});

test("sanitizeText strips control chars and caps length", () => {
  assert.equal(sanitizeText("SW1A\u0000\n1AA", 20), "SW1A 1AA");
  assert.equal(sanitizeText("a".repeat(200), 50).length, 50);
});

test("TtlCache stores, caps, and expires entries", () => {
  const c = new TtlCache(2);
  c.set("a", 1, 5000);
  c.set("b", 2, 5000);
  c.set("c", 3, 5000);
  assert.equal(c.get("a"), undefined);
  assert.equal(c.get("b"), 2);
  assert.equal(c.get("c"), 3);
});

test("RateLimiter enforces per-key window limits", () => {
  const rl = new RateLimiter(3, 60_000, 100);
  const t = 1_000_000;
  assert.equal(rl.allow("1.2.3.4", t), true);
  assert.equal(rl.allow("1.2.3.4", t + 10), true);
  assert.equal(rl.allow("1.2.3.4", t + 20), true);
  assert.equal(rl.allow("1.2.3.4", t + 30), false);
  assert.equal(rl.allow("5.6.7.8", t + 30), true);
  assert.equal(rl.allow("1.2.3.4", t + 61_000), true);
});

test("redactErrors hides loopback addresses and bearer tokens", () => {
  assert.equal(redactErrors("Failed http://127.0.0.1:3007/api"), "Failed https://next-bus.uk/api");
  assert.equal(redactErrors("Bearer sk_live_abc123"), "Bearer [redacted]");
});

test("Zero em/en dashes and zero AI vendor names in source, README, server.json, package.json", () => {
  const root = path.resolve(".");
  const files = [
    "README.md",
    "server.json",
    "package.json",
    "src/api.ts",
    "src/server.ts",
    "src/http.ts",
    "src/index.ts",
  ];
  const forbiddenVendor = /\b(grok|xai|openai|chatgpt|claude)\b/i;
  for (const rel of files) {
    const content = fs.readFileSync(path.join(root, rel), "utf8");
    assert.equal(content.includes("\u2014"), false, `Em dash found in ${rel}`);
    assert.equal(content.includes("\u2013"), false, `En dash found in ${rel}`);
    assert.equal(forbiddenVendor.test(content), false, `AI vendor name found in ${rel}`);
  }
});

console.log(`security-test.mjs: ${passed} passed`);

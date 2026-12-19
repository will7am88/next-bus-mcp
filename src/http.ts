#!/usr/bin/env node
import express, { type Request, type Response } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { VERSION, redactErrors } from "./api.js";
import { createServer } from "./server.js";

export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly maxKeys: number;

  constructor(maxRequests = 60, windowMs = 60_000, maxKeys = 10_000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }

  allow(key: string, now = Date.now()): boolean {
    const cutoff = now - this.windowMs;
    const prev = this.hits.get(key);
    const recent = prev ? prev.filter((t) => t > cutoff) : [];

    if (recent.length >= this.maxRequests) {
      this.hits.set(key, recent);
      return false;
    }

    if (!prev && this.hits.size >= this.maxKeys) {
      const oldestKey = this.hits.keys().next().value;
      if (oldestKey !== undefined) this.hits.delete(oldestKey);
    }

    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }
}

function methodNotAllowed(res: Response) {
  res.status(405).json({
    jsonrpc: "2.0",
    error: { code: -32000, message: "Method not allowed. Send MCP requests with POST /mcp." },
    id: null,
  });
}

function clientKey(req: Request): string {
  const realIp = req.headers["x-real-ip"];
  if (typeof realIp === "string" && realIp.trim()) return realIp.trim();
  return req.ip || req.socket.remoteAddress || "unknown";
}

export function createHttpApp(options?: { rateLimitMax?: number; rateLimitWindowMs?: number }) {
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(express.json({ limit: "256kb" }));

  const limiter = new RateLimiter(
    options?.rateLimitMax ?? Number(process.env.RATE_LIMIT_MAX ?? 60),
    options?.rateLimitWindowMs ?? 60_000
  );

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", name: "next-bus-mcp", version: VERSION });
  });

  const allowedHosts = (process.env.MCP_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);

  app.post("/mcp", async (req: Request, res: Response) => {
    if (!limiter.allow(clientKey(req))) {
      res.status(429).json({
        jsonrpc: "2.0",
        error: { code: -32000, message: "Rate limit exceeded. Please retry in a moment." },
        id: null,
      });
      return;
    }

    const server = createServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      ...(allowedHosts.length > 0 ? { enableDnsRebindingProtection: true, allowedHosts } : {}),
    });

    res.on("close", () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error("MCP request failed:", redactErrors(err instanceof Error ? err.message : String(err)));
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        });
      }
    }
  });

  app.get("/mcp", (_req, res) => methodNotAllowed(res));
  app.delete("/mcp", (_req, res) => methodNotAllowed(res));

  return app;
}

export function startHttpServer() {
  const port = Number(process.env.PORT ?? 3038);
  const host = process.env.HOST ?? "127.0.0.1";
  const app = createHttpApp();
  return app.listen(port, host, () => {
    console.error(`next-bus-mcp ${VERSION} Streamable HTTP listening on http://${host}:${port}/mcp`);
  });
}

if (process.env.NEXTBUS_NO_AUTOSTART !== "1") {
  startHttpServer();
}

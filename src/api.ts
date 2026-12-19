export const VERSION = "0.1.0";
export const USER_AGENT = `next-bus-mcp/${VERSION} (+https://next-bus.uk)`;
export const DEFAULT_BASE_URL = "https://next-bus.uk";

const ALLOWED_PUBLIC_HOSTS = new Set(["next-bus.uk", "www.next-bus.uk"]);
const ATCO_REGEX = /^[A-Za-z0-9]{4,20}$/;
const ROUTE_REGEX = /^[A-Za-z0-9\- /]{1,20}$/;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15_000;

export class NextBusError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "NextBusError";
    this.status = status;
  }
}

export function redactErrors(text: string): string {
  return text
    .replace(/http:\/\/127\.0\.0\.1:\d+/g, "https://next-bus.uk")
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer [redacted]");
}

export function resolveBaseUrl(
  raw = process.env.NEXTBUS_BASE_URL,
  allowLocalhost = process.env.NEXTBUS_ALLOW_LOCALHOST === "1"
): string {
  const value = (raw ?? "").trim();
  if (!value) return DEFAULT_BASE_URL;

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new NextBusError("Invalid NEXTBUS_BASE_URL");
  }

  if (parsed.username || parsed.password) {
    throw new NextBusError("NEXTBUS_BASE_URL must not contain credentials");
  }
  if (parsed.search || parsed.hash) {
    throw new NextBusError("NEXTBUS_BASE_URL must not contain query parameters or fragments");
  }
  if (parsed.pathname !== "/" && parsed.pathname !== "") {
    throw new NextBusError("NEXTBUS_BASE_URL must not contain a path");
  }

  const host = parsed.hostname.toLowerCase();
  if (parsed.protocol === "https:" && ALLOWED_PUBLIC_HOSTS.has(host)) {
    if (parsed.port && parsed.port !== "443") {
      throw new NextBusError("NEXTBUS_BASE_URL must use standard HTTPS port");
    }
    return `https://${host}`;
  }

  if (allowLocalhost && parsed.protocol === "http:" && host === "127.0.0.1") {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1024 || portNum > 65535) {
      throw new NextBusError("Localhost NEXTBUS_BASE_URL requires a valid unprivileged port");
    }
    return `http://127.0.0.1:${portNum}`;
  }

  throw new NextBusError("NEXTBUS_BASE_URL must be https://next-bus.uk");
}

export function sanitizeText(input: string, maxLen = 100): string {
  const cleaned = input.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return cleaned.slice(0, maxLen);
}

export function validateAtco(raw: string, fieldName = "atco"): string {
  const cleaned = raw.trim();
  if (!ATCO_REGEX.test(cleaned)) {
    throw new NextBusError(
      `Invalid ${fieldName}: expected 4 to 20 alphanumeric characters (for example 490004555P or 0100BRA10793)`
    );
  }
  return cleaned;
}

export function validateRoute(raw: string): string {
  const cleaned = raw.trim();
  if (!cleaned || !ROUTE_REGEX.test(cleaned)) {
    throw new NextBusError("Invalid route: expected 1 to 20 alphanumeric characters (for example 11, 52, X1, or N9)");
  }
  return cleaned;
}

export function validateUkCoords(lat?: number, lon?: number): { lat?: number; lon?: number } {
  if (lat === undefined && lon === undefined) return {};
  if (lat === undefined || lon === undefined) {
    throw new NextBusError("Provide both lat and lon together");
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw new NextBusError("Coordinates must be finite numbers");
  }
  if (lat < 49.0 || lat > 61.5 || lon < -9.0 || lon > 2.5) {
    throw new NextBusError("Coordinates must be within Great Britain / UK bounds (lat 49.0 to 61.5, lon -9.0 to 2.5)");
  }
  return { lat, lon };
}

interface CacheEntry {
  expiresAt: number;
  value: unknown;
}

export class TtlCache {
  private readonly store = new Map<string, CacheEntry>();
  private readonly maxEntries: number;

  constructor(maxEntries = 500) {
    this.maxEntries = maxEntries;
  }

  get<T>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value as T;
  }

  set(key: string, value: unknown, ttlMs: number): void {
    if (ttlMs <= 0) return;
    if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) this.store.delete(oldestKey);
    }
    this.store.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  clear(): void {
    this.store.clear();
  }
}

export const responseCache = new TtlCache(500);

export async function fetchNextBusJson<T>(
  endpointPath: string,
  params: Record<string, string | number | undefined>,
  ttlMs = 0
): Promise<T> {
  if (!endpointPath.startsWith("/api/")) {
    throw new NextBusError("Internal error: invalid endpoint path");
  }

  const baseUrl = resolveBaseUrl();
  const url = new URL(endpointPath, baseUrl);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") {
      url.searchParams.set(k, String(v));
    }
  }

  const cacheKey = `${endpointPath}?${url.searchParams.toString()}`;
  if (ttlMs > 0) {
    const cached = responseCache.get<T>(cacheKey);
    if (cached !== undefined) return cached;
  }

  let res: Response;
  try {
    res = await fetch(url.toString(), {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new NextBusError(`Could not reach Next-Bus UK: ${redactErrors(msg)}`);
  }

  const contentLength = Number(res.headers.get("content-length") ?? "0");
  if (contentLength > MAX_RESPONSE_BYTES) {
    throw new NextBusError("Upstream response exceeded size limit", 502);
  }

  const rawText = await res.text();
  if (Buffer.byteLength(rawText, "utf8") > MAX_RESPONSE_BYTES) {
    throw new NextBusError("Upstream response exceeded size limit", 502);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new NextBusError(`Unexpected non-JSON response from Next-Bus UK (HTTP ${res.status})`, res.status);
  }

  if (!res.ok) {
    const errMsg =
      typeof parsed === "object" && parsed !== null && "error" in parsed
        ? String((parsed as { error: unknown }).error)
        : `Request failed with HTTP ${res.status}`;
    throw new NextBusError(redactErrors(errMsg), res.status);
  }

  if (ttlMs > 0) {
    responseCache.set(cacheKey, parsed, ttlMs);
  }
  return parsed as T;
}

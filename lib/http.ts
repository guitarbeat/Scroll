// Minimal request/response shapes shared by the Vercel functions in api/ and
// the local Express server in server.ts (Express is API-compatible here).
export interface ApiRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  query?: Record<string, unknown>;
  body?: unknown;
  socket?: { remoteAddress?: string };
}

export interface ApiResponse {
  status(code: number): ApiResponse;
  json(body: unknown): unknown;
  setHeader(name: string, value: string | string[]): unknown;
}

export function headerValue(req: ApiRequest, name: string): string | undefined {
  const raw = req.headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0];
  return raw;
}

/** Best-effort client IP (Vercel and most proxies set x-forwarded-for). */
export function getClientIp(req: ApiRequest): string {
  const forwarded = headerValue(req, "x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return headerValue(req, "x-real-ip") || req.socket?.remoteAddress || "unknown";
}

export function isJsonRequest(req: ApiRequest): boolean {
  const type = headerValue(req, "content-type") || "";
  return type.toLowerCase().includes("application/json");
}

export class BodyParseError extends Error {}

/** Parses the request body (already-parsed object or raw string) and reports its size in bytes. */
export function readJsonBody(req: ApiRequest): { value: unknown; size: number } {
  const body = req.body;
  if (body === undefined || body === null || body === "") return { value: {}, size: 0 };
  if (typeof body === "string") {
    try {
      return { value: JSON.parse(body), size: Buffer.byteLength(body) };
    } catch {
      throw new BodyParseError("Request body is not valid JSON");
    }
  }
  return { value: body, size: Buffer.byteLength(JSON.stringify(body)) };
}

export function methodNotAllowed(res: ApiResponse, allowed: string[]) {
  res.setHeader("Allow", allowed.join(", "));
  return res.status(405).json({ error: "Method Not Allowed" });
}

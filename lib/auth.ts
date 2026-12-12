import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { headerValue, type ApiRequest, type ApiResponse } from "./http.js";

// Shared-passcode gate for the communal scroll.
//
//   SCROLL_PASSCODE        the passcode people type to unlock the scroll
//   SCROLL_SESSION_SECRET  random string (32+ chars) used to sign session cookies
//
// Both are required; the API fails closed (503) when either is missing.

export const SESSION_COOKIE = "scroll_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
export const MIN_SECRET_LENGTH = 32;

export interface AuthConfig {
  passcode: string;
  secret: string;
}

export interface Session {
  /** Random, server-assigned identity for this browser session. */
  sub: string;
  /** Expiry, seconds since epoch. */
  exp: number;
}

export function getAuthConfig(env: Record<string, string | undefined> = process.env): AuthConfig | null {
  const passcode = env.SCROLL_PASSCODE?.trim();
  const secret = env.SCROLL_SESSION_SECRET?.trim();
  if (!passcode || !secret || secret.length < MIN_SECRET_LENGTH) return null;
  return { passcode, secret };
}

/** Constant-time passcode comparison (hashing first equalises lengths). */
export function verifyPasscode(candidate: unknown, expected: string): boolean {
  if (typeof candidate !== "string") return false;
  const trimmed = candidate.trim();
  if (trimmed.length === 0 || trimmed.length > 256) return false;
  const a = createHash("sha256").update(trimmed).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

const SUB_RE = /^[A-Za-z0-9_-]{8,32}$/;

export function createSessionToken(
  secret: string,
  now: number = Date.now(),
  ttlSeconds: number = SESSION_TTL_SECONDS
): { token: string; session: Session } {
  const session: Session = {
    sub: randomBytes(12).toString("base64url"),
    exp: Math.floor(now / 1000) + ttlSeconds,
  };
  const payload = Buffer.from(JSON.stringify(session)).toString("base64url");
  return { token: payload + "." + sign(payload, secret), session };
}

export function verifySessionToken(token: unknown, secret: string, now: number = Date.now()): Session | null {
  if (typeof token !== "string" || token.length === 0 || token.length > 512) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  const expected = Buffer.from(sign(payload, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!parsed || typeof parsed.sub !== "string" || !SUB_RE.test(parsed.sub)) return null;
    if (typeof parsed.exp !== "number" || parsed.exp * 1000 <= now) return null;
    return { sub: parsed.sub, exp: parsed.exp };
  } catch {
    return null;
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const name = part.slice(0, idx).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      out[name] = part.slice(idx + 1).trim();
    }
  }
  return out;
}

/** Secure cookies everywhere except plain-http localhost development. */
export function shouldUseSecureCookie(req: ApiRequest): boolean {
  const proto = headerValue(req, "x-forwarded-proto");
  if (proto) return proto.split(",")[0].trim() === "https";
  const host = (headerValue(req, "host") || "").toLowerCase();
  const isLocal = host.startsWith("localhost") || host.startsWith("127.0.0.1") || host.startsWith("[::1]");
  return !isLocal;
}

export function serializeSessionCookie(token: string, maxAgeSeconds: number, secure: boolean): string {
  return [
    SESSION_COOKIE + "=" + token,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=" + Math.max(0, Math.floor(maxAgeSeconds)),
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

export function getSession(req: ApiRequest, config: AuthConfig | null = getAuthConfig()): Session | null {
  if (!config) return null;
  const cookies = parseCookies(headerValue(req, "cookie"));
  return verifySessionToken(cookies[SESSION_COOKIE], config.secret);
}

/**
 * Returns the caller's session, or sends 503 (gate not configured) / 401
 * (missing or invalid session) and returns null.
 */
export function requireSession(req: ApiRequest, res: ApiResponse): Session | null {
  const config = getAuthConfig();
  if (!config) {
    res.status(503).json({ error: "Scroll passcode is not configured on the server" });
    return null;
  }
  const session = getSession(req, config);
  if (!session) {
    res.status(401).json({ error: "Passcode required" });
    return null;
  }
  return session;
}

import {
  SESSION_TTL_SECONDS,
  createSessionToken,
  getAuthConfig,
  getSession,
  serializeSessionCookie,
  shouldUseSecureCookie,
  verifyPasscode,
} from "../lib/auth.js";
import { BodyParseError, getClientIp, isJsonRequest, methodNotAllowed, readJsonBody, type ApiRequest, type ApiResponse } from "../lib/http.js";
import { checkRateLimitShared, enforceRateLimit } from "../lib/rateLimit.js";
import { getRedis } from "../lib/redisStore.js";

export const LOGIN_ATTEMPT_LIMIT = 10;
export const LOGIN_WINDOW_MS = 15 * 60_000;

// GET    /api/session  -> { authenticated, configured }
// POST   /api/session  { passcode } -> sets a signed HttpOnly session cookie
// DELETE /api/session  -> clears the cookie
export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader("Cache-Control", "no-store");
  const config = getAuthConfig();

  if (req.method === "GET") {
    return res.status(200).json({ configured: !!config, authenticated: !!getSession(req, config) });
  }

  if (req.method === "DELETE") {
    res.setHeader("Set-Cookie", serializeSessionCookie("", 0, shouldUseSecureCookie(req)));
    return res.status(200).json({ authenticated: false });
  }

  if (req.method !== "POST") return methodNotAllowed(res, ["GET", "POST", "DELETE"]);

  if (!config) return res.status(503).json({ error: "Scroll passcode is not configured on the server" });
  if (!isJsonRequest(req)) return res.status(415).json({ error: "Expected application/json" });

  let redis = null;
  try {
    redis = await getRedis();
  } catch {
    redis = null; // fall back to per-instance limiting
  }
  const limited = await checkRateLimitShared(redis, "login:" + getClientIp(req), LOGIN_ATTEMPT_LIMIT, LOGIN_WINDOW_MS);
  if (!enforceRateLimit(res, limited)) return;

  let body: unknown;
  try {
    body = readJsonBody(req).value;
  } catch (err) {
    if (err instanceof BodyParseError) return res.status(400).json({ error: err.message });
    throw err;
  }
  const passcode = (body as { passcode?: unknown } | null)?.passcode;
  if (!verifyPasscode(passcode, config.passcode)) {
    return res.status(401).json({ error: "That passcode doesn't open the scroll." });
  }

  const { token } = createSessionToken(config.secret);
  res.setHeader("Set-Cookie", serializeSessionCookie(token, SESSION_TTL_SECONDS, shouldUseSecureCookie(req)));
  return res.status(200).json({ authenticated: true });
}

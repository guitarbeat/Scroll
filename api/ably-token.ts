import Ably from "ably";
import type { TokenParams } from "ably";
import { requireSession } from "../lib/auth.js";
import { getClientIp, methodNotAllowed, type ApiRequest, type ApiResponse } from "../lib/http.js";
import { checkRateLimit, enforceRateLimit } from "../lib/rateLimit.js";

export const SHAPES_CHANNEL = "scroll:shapes";
export const CURSORS_CHANNEL = "scroll:cursors";

/**
 * Token parameters for an authenticated scribe. The clientId is derived from
 * the signed session, never from client input. History is only needed on the
 * shapes channel (short replay on load); cursors only use presence.
 */
export function buildTokenParams(sessionSub: string) {
  const params = {
    clientId: "scribe-" + sessionSub,
    capability: {
      [SHAPES_CHANNEL]: ["publish", "subscribe", "history"],
      [CURSORS_CHANNEL]: ["presence", "subscribe"],
    },
    ttl: 3_600_000, // 1 hour
  } satisfies TokenParams;
  return params;
}

// Mints a short-lived Ably token request for the browser. The secret API key
// never leaves the server.
export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" && req.method !== "POST") return methodNotAllowed(res, ["GET", "POST"]);

  const session = requireSession(req, res);
  if (!session) return;
  if (!enforceRateLimit(res, checkRateLimit("ably:" + session.sub + ":" + getClientIp(req), 30, 10 * 60_000))) return;

  const apiKey = process.env.ABLY_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "ABLY_API_KEY not configured" });

  try {
    const rest = new Ably.Rest(apiKey);
    const tokenRequest = await rest.auth.createTokenRequest(buildTokenParams(session.sub));
    return res.status(200).json(tokenRequest);
  } catch (err) {
    console.error("[ably-token] Error creating token request:", err);
    return res.status(500).json({ error: "Could not create realtime token" });
  }
}

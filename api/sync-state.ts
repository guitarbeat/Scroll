import { requireSession } from "../lib/auth.js";
import { applyDelta, loadCanvas } from "../lib/canvasStore.js";
import { BodyParseError, getClientIp, isJsonRequest, methodNotAllowed, readJsonBody, type ApiRequest, type ApiResponse } from "../lib/http.js";
import { checkRateLimit, enforceRateLimit } from "../lib/rateLimit.js";
import { isRedisConfigured } from "../lib/redisStore.js";
import { getCanvasStorage, noteStorageFailure } from "../lib/storage.js";
import { validateSyncPayload } from "../lib/syncValidation.js";

// GET  /api/sync-state              -> { schema, shapes, deleted } (full canvas for new joiners)
// GET  /api/sync-state?status=true  -> { redisConfigured, reachable, database } (no writes, no secrets)
// POST /api/sync-state  { upserted, deleted } -> persists shape diffs
// All routes require a valid passcode session. Cursors go through Ably presence.
export default async function handler(req: ApiRequest, res: ApiResponse) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" && req.method !== "POST") return methodNotAllowed(res, ["GET", "POST"]);

  const session = requireSession(req, res);
  if (!session) return;
  const who = session.sub + ":" + getClientIp(req);

  if (req.method === "GET") {
    if (!enforceRateLimit(res, checkRateLimit("sync-get:" + who, 60, 60_000))) return;

    if (req.query?.status === "true") {
      let database: "redis" | "memory" | null = null;
      try {
        const storage = await getCanvasStorage();
        database = storage.database;
        await storage.redis.ping();
        return res.status(200).json({ redisConfigured: isRedisConfigured(), reachable: true, database });
      } catch (err) {
        noteStorageFailure(err, database);
        return res.status(200).json({ redisConfigured: isRedisConfigured(), reachable: false, database });
      }
    }

    let database: "redis" | "memory" | null = null;
    try {
      const storage = await getCanvasStorage();
      database = storage.database;
      const state = await loadCanvas(storage.redis);
      return res.status(200).json(state);
    } catch (err) {
      noteStorageFailure(err, database);
      return res.status(503).json({ error: "Canvas storage is temporarily unavailable" });
    }
  }

  // POST
  if (!enforceRateLimit(res, checkRateLimit("sync-post:" + who, 120, 60_000))) return;
  if (!isJsonRequest(req)) return res.status(415).json({ error: "Expected application/json" });

  let parsed: { value: unknown; size: number };
  try {
    parsed = readJsonBody(req);
  } catch (err) {
    if (err instanceof BodyParseError) return res.status(400).json({ error: err.message });
    throw err;
  }
  const result = validateSyncPayload(parsed.value, parsed.size);
  if ("error" in result) {
    return res.status(result.error === "Payload too large" ? 413 : 400).json({ error: result.error });
  }

  let database: "redis" | "memory" | null = null;
  try {
    const storage = await getCanvasStorage();
    database = storage.database;
    await applyDelta(storage.redis, result.value);
    return res.status(200).json({ success: true, database });
  } catch (err) {
    noteStorageFailure(err, database);
    return res.status(503).json({ error: "Could not save changes; please retry" });
  }
}

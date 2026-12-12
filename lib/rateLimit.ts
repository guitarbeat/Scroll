import type { ApiResponse } from "./http.js";
import type { SyncRedis } from "./redisStore.js";

// Fixed-window rate limiting. The in-memory limiter is per serverless
// instance (best effort); the Redis-backed limiter is shared across instances
// and is used for passcode attempts when Redis is available.

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 10_000;

export function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now: number = Date.now()
): RateLimitResult {
  if (buckets.size > MAX_BUCKETS) {
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  }
  let bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  const allowed = bucket.count <= limit;
  return {
    allowed,
    remaining: Math.max(0, limit - bucket.count),
    retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
  };
}

export async function checkRateLimitShared(
  redis: SyncRedis | null,
  key: string,
  limit: number,
  windowMs: number,
  now: number = Date.now()
): Promise<RateLimitResult> {
  if (!redis) return checkRateLimit(key, limit, windowMs, now);
  try {
    const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));
    const windowId = Math.floor(now / windowMs);
    const redisKey = "ratelimit:" + key + ":" + windowId;
    const count = Number(await redis.incr(redisKey));
    if (count === 1) await redis.expire(redisKey, windowSeconds);
    const resetAt = (windowId + 1) * windowMs;
    const allowed = count <= limit;
    return {
      allowed,
      remaining: Math.max(0, limit - count),
      retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil((resetAt - now) / 1000)),
    };
  } catch {
    return checkRateLimit(key, limit, windowMs, now);
  }
}

/** Sends a 429 and returns false when the result is over the limit. */
export function enforceRateLimit(res: ApiResponse, result: RateLimitResult): boolean {
  if (result.allowed) return true;
  res.setHeader("Retry-After", String(result.retryAfterSeconds));
  res.status(429).json({ error: "Too many requests. Please slow down.", retryAfterSeconds: result.retryAfterSeconds });
  return false;
}

/** Test helper. */
export function resetRateLimits() {
  buckets.clear();
}

import { createMemoryRedis } from "./memoryRedis.js";
import { getRedis, isRedisConfigured, reportRedisFailure, type SyncRedis } from "./redisStore.js";

let memory: SyncRedis | null = null;
let warned = false;

/**
 * Durable canvas storage: Redis when REDIS_URL/KV_URL is configured, otherwise
 * an in-memory store intended for local development only.
 */
export async function getCanvasStorage(): Promise<{ redis: SyncRedis; database: "redis" | "memory" }> {
  if (isRedisConfigured()) {
    const redis = await getRedis();
    if (redis) return { redis, database: "redis" };
  }
  if (!warned && (process.env.VERCEL || process.env.NODE_ENV === "production")) {
    console.warn("[storage] REDIS_URL/KV_URL not set — canvas data is only kept in memory on this instance.");
    warned = true;
  }
  memory ??= createMemoryRedis();
  return { redis: memory, database: "memory" };
}

/** Records a storage failure so the next request reconnects with backoff. */
export function noteStorageFailure(err: unknown, database: "redis" | "memory" | null) {
  if (database !== "memory" && isRedisConfigured()) reportRedisFailure(err);
}

/** Test helper. */
export function resetMemoryStorage() {
  memory = null;
}
